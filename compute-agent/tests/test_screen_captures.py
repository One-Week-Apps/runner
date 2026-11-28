import asyncio
from unittest.mock import AsyncMock

import pytest

import app.screen_captures as captures_module
from app.models import CapturesRequest, NodeCapture
from app.pipeline.command_runner import CommandResult, LowPriorityCommandRunner
from app.screen_captures import run_captures
from tests.test_job_runner import FakeCommandRunner

REQUEST = CapturesRequest.model_validate({
    "jobId": "cap-1",
    "repo": "One-Week-Apps/SalsaCoach-iOS",
    "cloneUrl": "https://github.com/One-Week-Apps/SalsaCoach-iOS.git",
    "baseBranch": "main",
    "callbackUrl": "http://127.0.0.1:3939/api/captures/cap-1/callback",
})


@pytest.fixture(autouse=True)
def mock_post_callback(monkeypatch: pytest.MonkeyPatch):
    mock = AsyncMock()
    monkeypatch.setattr(captures_module, "post_callback", mock)
    return mock


@pytest.fixture
def exported(monkeypatch: pytest.MonkeyPatch):
    calls = []

    async def fake_export(runner, *, result_bundle, output_dir, base_url, job_id, timeout):
        calls.append(result_bundle)
        return [NodeCapture(node_id="Stats", screenshot_url=f"{base_url}/screenshots/{job_id}/stats.png", action="StatsUITests/testWeek",
                            captured_at="now", scenario="StatsUITests", voice_over=["Statistiques", "Cette semaine"])]

    monkeypatch.setattr(captures_module, "export_screenshots", fake_export)
    monkeypatch.setattr(captures_module, "upgrade_capture_helper", lambda path: [])
    return calls


async def test_runs_the_existing_ui_tests_on_the_base_branch_in_its_own_clone_and_sends_the_screens(mock_post_callback, exported, tmp_path):
    runner = FakeCommandRunner()

    await run_captures(REQUEST, runner=runner, timeout_seconds=60, screenshots_dir=tmp_path / "shots", base_url="http://mac:8000",
                       repos_dir=tmp_path / "repos", list_dir=lambda _: ["SalsaCoach.xcodeproj"])

    clone = next(call for call in runner.calls if call[:2] == ["git", "clone"])
    assert clone[-1] == str(tmp_path / "repos" / ".captures" / "One-Week-Apps" / "SalsaCoach-iOS")
    assert ["git", "checkout", "--detach", "origin/main"] in runner.calls
    assert not runner.was_called_with_prefix("git", "push")
    assert not runner.was_called_with_prefix("claude", "-p")
    assert runner.was_called_with_prefix("xcodebuild", "test-without-building")
    body = mock_post_callback.await_args.args[1]
    assert body.outcome == "success"
    assert [n.voice_over for n in body.nodes] == [["Statistiques", "Cette semaine"]]
    assert mock_post_callback.await_args.args[0] == REQUEST.callback_url


async def test_a_crash_after_the_retry_keeps_the_screens_already_taken(mock_post_callback, exported, tmp_path):
    runner = FakeCommandRunner(overrides={("xcodebuild", "test-without-building"): CommandResult(65, "", "Test runner crashed")})

    await run_captures(REQUEST, runner=runner, timeout_seconds=60, screenshots_dir=tmp_path / "shots", base_url="http://mac:8000",
                       repos_dir=tmp_path / "repos", list_dir=lambda _: ["SalsaCoach.xcodeproj"])

    body = mock_post_callback.await_args.args[1]
    assert body.outcome == "failure"
    assert len(body.nodes) == 1
    assert "crashed" in body.error


async def test_a_build_that_fails_skips_the_step_without_screens(mock_post_callback, exported, tmp_path):
    runner = FakeCommandRunner(overrides={("xcodebuild", "build-for-testing"): CommandResult(65, "", "error: no such module")})

    await run_captures(REQUEST, runner=runner, timeout_seconds=60, screenshots_dir=tmp_path / "shots", base_url="http://mac:8000",
                       repos_dir=tmp_path / "repos", list_dir=lambda _: ["SalsaCoach.xcodeproj"])

    body = mock_post_callback.await_args.args[1]
    assert body.outcome == "failure"
    assert body.nodes == []
    assert exported == []


async def test_past_the_time_limit_the_step_stops_and_says_so(mock_post_callback, exported, tmp_path):
    class SlowRunner(FakeCommandRunner):
        async def run(self, args, *, cwd=None, timeout):
            if args[:2] == ["xcodebuild", "test-without-building"]:
                await asyncio.sleep(10)
            return await super().run(args, cwd=cwd, timeout=timeout)

    await run_captures(REQUEST, runner=SlowRunner(), timeout_seconds=0.2, screenshots_dir=tmp_path / "shots", base_url="http://mac:8000",
                       repos_dir=tmp_path / "repos", list_dir=lambda _: ["SalsaCoach.xcodeproj"])

    body = mock_post_callback.await_args.args[1]
    assert body.outcome == "failure"
    assert "time limit" in body.error


async def test_low_priority_commands_let_the_developer_s_own_work_go_first():
    inner = FakeCommandRunner(overrides={("taskpolicy", "-c"): CommandResult(0, "", "")})

    await LowPriorityCommandRunner(inner).run(["xcodebuild", "build-for-testing"], timeout=5)

    assert inner.calls == [["taskpolicy", "-c", "utility", "xcodebuild", "build-for-testing"]]
