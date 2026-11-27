"""Tools Studio provides for one task: written outside the repository, plugged into Claude Code, then deleted.

Studio sends the files, the command of a local MCP server (stdio) and, optionally, a hook on file writes, with
placeholders this module fills: {folder} (where the files are), {state} (a state folder), {repo}, {scheme},
{simulator}, {workspace}, {project}. Claude Code gets the server through --mcp-config (strict: the developer's
own MCP servers are ignored), the hook through --settings, and only the server's listed tools are allowed.
Nothing is written in the repository: the tools can never be committed.
"""
import json
import shlex
import shutil
import tempfile
from pathlib import Path
from typing import NamedTuple, Optional

_NAME = "abcdefghijklmnopqrstuvwxyz0123456789_-"


class TaskTools(NamedTuple):
    folder: Path
    cli_args: "list[str]"
    allowed_tools: "list[str]"


def _fill(parts: "list[str]", values: "dict[str, str]") -> "list[str]":
    filled = []
    for part in parts:
        for key, value in values.items():
            part = part.replace("{" + key + "}", value)
        filled.append(part)
    return filled


def _safe_name(name: str) -> bool:
    return bool(name) and all(c in _NAME + "." for c in name.lower()) and "/" not in name and not name.startswith(".")


def install_task_tools(toolkit: Optional[dict], *, repo_path: str, scheme: str, container: Optional[list],
                       simulator_id: str) -> Optional[TaskTools]:
    """Writes the tools in a new temporary folder and returns what to add to `claude -p`; None without tools."""
    if not isinstance(toolkit, dict):
        return None
    files, server = toolkit.get("files"), toolkit.get("server")
    if not isinstance(files, dict) or not isinstance(server, dict) or not files:
        return None
    name, command, tools = server.get("name"), server.get("command"), server.get("tools")
    if not (isinstance(name, str) and _safe_name(name) and isinstance(command, list) and command
            and isinstance(tools, list) and all(isinstance(t, str) and _safe_name(t) for t in tools)):
        return None
    if not all(isinstance(f, str) and _safe_name(f) and isinstance(c, str) for f, c in files.items()):
        return None

    folder = Path(tempfile.mkdtemp(prefix="task-tools-"))
    state = folder / "state"
    state.mkdir()
    for file_name, content in files.items():
        (folder / file_name).write_text(content)
    container = container or []
    values = {
        "folder": str(folder), "state": str(state), "repo": str(Path(repo_path).resolve()), "scheme": scheme,
        "simulator": simulator_id,
        "workspace": container[1] if container[:1] == ["-workspace"] and len(container) > 1 else "",
        "project": container[1] if container[:1] == ["-project"] and len(container) > 1 else "",
    }
    server_command = _fill([str(p) for p in command], values)
    mcp_config = folder / "mcp.json"
    mcp_config.write_text(json.dumps({"mcpServers": {name: {
        "type": "stdio", "command": server_command[0], "args": server_command[1:]}}}))
    cli_args = ["--mcp-config", str(mcp_config), "--strict-mcp-config"]

    hook = toolkit.get("hook")
    if isinstance(hook, dict) and isinstance(hook.get("command"), list) and isinstance(hook.get("matcher"), str):
        hook_command = shlex.join(_fill([str(p) for p in hook["command"]], values))
        settings = {"hooks": {"PreToolUse": [{"matcher": hook["matcher"], "hooks": [{"type": "command", "command": hook_command}]}]}}
        settings_file = folder / "settings.json"
        settings_file.write_text(json.dumps(settings))
        cli_args += ["--settings", str(settings_file)]

    return TaskTools(folder, cli_args, [f"mcp__{name}__{tool}" for tool in tools])


def remove_task_tools(tools: Optional[TaskTools]) -> None:
    if tools:
        shutil.rmtree(tools.folder, ignore_errors=True)
