import json
import shlex

from app.pipeline.claude_dev import build_prompt
from app.pipeline.task_tools import install_task_tools, remove_task_tools

TOOLKIT = {
    "files": {"server.py": "print('server')", "lock.py": "print('lock')"},
    "server": {"name": "studio", "command": ["python3", "{folder}/server.py", "--repo", "{repo}", "--state", "{state}",
                                              "--scheme", "{scheme}", "--simulator", "{simulator}",
                                              "--workspace", "{workspace}", "--project", "{project}"],
               "tools": ["run_one", "prove_one"]},
    "hook": {"matcher": "Write|Edit|MultiEdit", "command": ["python3", "{folder}/lock.py", "--state", "{state}"]},
}


def install(tmp_path, toolkit=TOOLKIT):
    return install_task_tools(toolkit, repo_path=str(tmp_path), scheme="App", container=["-workspace", "App.xcworkspace"],
                              simulator_id="SIM-1")


def test_the_tools_are_written_outside_the_repository_and_removed_afterwards(tmp_path):
    tools = install(tmp_path)
    assert tools.folder.is_dir() and tmp_path.resolve() not in tools.folder.resolve().parents
    assert (tools.folder / "server.py").read_text() == "print('server')"
    assert list(tmp_path.iterdir()) == []
    remove_task_tools(tools)
    assert not tools.folder.exists()


def test_the_server_is_plugged_strictly_with_its_placeholders_filled(tmp_path):
    tools = install(tmp_path)
    assert tools.cli_args[:3] == ["--mcp-config", str(tools.folder / "mcp.json"), "--strict-mcp-config"]
    server = json.loads((tools.folder / "mcp.json").read_text())["mcpServers"]["studio"]
    assert server["command"] == "python3"
    assert server["args"] == [f"{tools.folder}/server.py", "--repo", str(tmp_path.resolve()), "--state", f"{tools.folder}/state",
                              "--scheme", "App", "--simulator", "SIM-1", "--workspace", "App.xcworkspace", "--project", ""]
    remove_task_tools(tools)


def test_only_the_servers_tools_are_allowed(tmp_path):
    tools = install(tmp_path)
    assert tools.allowed_tools == ["mcp__studio__run_one", "mcp__studio__prove_one"]
    remove_task_tools(tools)


def test_the_hook_goes_through_flag_settings(tmp_path):
    tools = install(tmp_path)
    assert tools.cli_args[3:] == ["--settings", str(tools.folder / "settings.json")]
    hook = json.loads((tools.folder / "settings.json").read_text())["hooks"]["PreToolUse"][0]
    assert hook["matcher"] == "Write|Edit|MultiEdit"
    assert shlex.split(hook["hooks"][0]["command"]) == ["python3", f"{tools.folder}/lock.py", "--state", f"{tools.folder}/state"]
    remove_task_tools(tools)


def test_no_tools_or_a_malformed_toolkit_changes_nothing(tmp_path):
    assert install(tmp_path, None) is None
    assert install(tmp_path, {"files": {}, "server": TOOLKIT["server"]}) is None
    assert install(tmp_path, {**TOOLKIT, "files": {"../escape.py": "x"}}) is None
    assert install(tmp_path, {**TOOLKIT, "server": {**TOOLKIT["server"], "tools": ["a b"]}}) is None


def test_with_tools_claude_code_runs_single_tests_through_them_only():
    prompt = build_prompt(description="d", instruction="initial_dev", last_feedback=None, tools=["mcp__studio__run_one"])
    assert "utilise seulement les outils de la tâche (run_one)" in prompt
    assert "ne lance ni build, ni tests" not in prompt
    assert "ne lance ni build, ni tests" in build_prompt(description="d", instruction="initial_dev", last_feedback=None)


async def test_the_dev_stage_plugs_the_tools_into_claude_code(tmp_path):
    from app.pipeline.claude_dev import ALLOWED_TOOLS, run_dev_stage
    from app.pipeline.command_runner import CommandResult

    class Runner:
        args = None

        async def run(self, args, *, cwd=None, timeout):
            Runner.args = list(args)
            return CommandResult(exit_code=0, stdout=json.dumps({"is_error": False, "result": "ok"}), stderr="", timed_out=False)

    tools = install(tmp_path)
    await run_dev_stage(Runner(), repo_path=str(tmp_path), description="d", instruction="initial_dev", last_feedback=None,
                        timeout=10, tools=tools)
    args = Runner.args
    assert args[args.index("--mcp-config") + 1] == str(tools.folder / "mcp.json")
    assert "--strict-mcp-config" in args and "--settings" in args
    allowed = args[args.index("--allowedTools") + 1:]
    assert allowed == [*ALLOWED_TOOLS, "mcp__studio__run_one", "mcp__studio__prove_one"]
    remove_task_tools(tools)
