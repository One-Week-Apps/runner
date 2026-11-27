import shutil
from typing import Optional, Union

from app.pipeline.command_runner import CommandRunner

_UI_RUNNER_STUCK = "failed to initialize for UI testing"


class BuildStageError(Exception):
    pass


class TestStageError(Exception):
    __test__ = False  # not a pytest test class


def _destination(simulator_id: str) -> str:
    return f"platform=iOS Simulator,id={simulator_id}"


def _destinations(simulator_id: Union[str, list]) -> list:
    ids = [simulator_id] if isinstance(simulator_id, str) else list(simulator_id)
    return [arg for udid in ids for arg in ("-destination", _destination(udid))]


async def run_build_stage(
    runner: CommandRunner,
    *,
    repo_path: str,
    scheme: str,
    simulator_id: str,
    timeout: float,
    container: Optional[list] = None,
) -> None:
    result = await runner.run(
        ["xcodebuild", "build-for-testing", *(container or []), "-scheme", scheme, "-destination", _destination(simulator_id)],
        cwd=repo_path,
        timeout=timeout,
    )
    if result.timed_out:
        raise BuildStageError("xcodebuild build timed out")
    if result.exit_code != 0:
        raise BuildStageError(f"xcodebuild build failed: {result.stderr or result.stdout}")


async def run_test_stage(
    runner: CommandRunner,
    *,
    repo_path: str,
    scheme: str,
    simulator_id: Union[str, list],
    timeout: float,
    container: Optional[list] = None,
    result_bundle: Optional[str] = None,
    skip_testing: Optional[list] = None,
    only_testing: Optional[list] = None,
) -> None:
    """Runs the tests already compiled by build-for-testing, without recompiling.

    Parallel testing is off, otherwise xcodebuild cold-boots simulator clones instead of using the one
    already running. Diagnostics collection is off: it cost ~35 s after a failure, and failures are
    already in the result bundle (measured: 96 s → 55 s).
    """
    bundle_args = ["-resultBundlePath", result_bundle] if result_bundle else []
    skip_args = [f"-skip-testing:{name}" for name in skip_testing or []]
    skip_args += [f"-only-testing:{name}" for name in only_testing or []]
    args = [
        "xcodebuild", "test-without-building", *(container or []), "-scheme", scheme, *_destinations(simulator_id),
        "-parallel-testing-enabled", "NO", "-collect-test-diagnostics", "never", *bundle_args, *skip_args,
    ]
    result = await runner.run(args, cwd=repo_path, timeout=timeout)
    if result.exit_code != 0 and _UI_RUNNER_STUCK in (result.stdout or "") + (result.stderr or ""):
        # A simulator left on for long can stop starting UI tests: reboot it, run once more.
        for udid in ([simulator_id] if isinstance(simulator_id, str) else list(simulator_id)):
            for step in (["shutdown", udid], ["boot", udid], ["bootstatus", udid, "-b"]):
                await runner.run(["xcrun", "simctl", *step], cwd=repo_path, timeout=300)
        if result_bundle:
            shutil.rmtree(result_bundle, ignore_errors=True)  # xcodebuild refuses an existing result bundle
        result = await runner.run(args, cwd=repo_path, timeout=timeout)
    if result.timed_out:
        raise TestStageError("xcodebuild test timed out")
    if result.exit_code != 0:
        raise TestStageError(f"xcodebuild test failed: {result.stderr or result.stdout}")
