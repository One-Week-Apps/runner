import asyncio
import logging
import os
import shutil
from pathlib import Path
from typing import Callable, Optional

import httpx

from app.models import CapturesCallbackBody, CapturesRequest
from app.pipeline.capture_helper import upgrade_capture_helper
from app.pipeline.command_runner import CommandRunner
from app.pipeline.preflight import detect_target, install_dependencies, pick_simulators
from app.pipeline.screenshots import export_screenshots
from app.pipeline.workspace import prepare_snapshot
from app.pipeline.xcode_stages import TestStageError, run_build_stage, run_test_stage

logger = logging.getLogger(__name__)


async def post_callback(callback_url: str, body: CapturesCallbackBody) -> None:
    async with httpx.AsyncClient(timeout=30) as client:
        await client.post(callback_url, json=body.model_dump(by_alias=True))


async def run_captures(
    job: CapturesRequest,
    *,
    runner: CommandRunner,
    timeout_seconds: float,
    screenshots_dir: Path,
    base_url: str,
    repos_dir: Path,
    list_dir: Callable[[str], list] = os.listdir,
) -> None:
    """Never blocks anything: a build that fails, a simulator that crashes or the time limit just end the step,
    with the screens already taken. The Runner only starts it when no task is waiting, and cancels it if one arrives."""
    job_dir = Path(screenshots_dir) / job.job_id
    bundle = str(job_dir / "result.xcresult")
    state: dict = {"tests_ran": False, "error": None}

    async def capture() -> None:
        simulator_ids = await pick_simulators(runner, devices="main", timeout=timeout_seconds)
        repo_path = await prepare_snapshot(runner, repos_dir=Path(repos_dir), slug=job.repo, clone_url=job.clone_url,
                                           base_branch=job.base_branch, timeout=timeout_seconds)
        await install_dependencies(runner, repo_path=repo_path, timeout=timeout_seconds, list_dir=list_dir)
        try:
            upgrade_capture_helper(repo_path)
        except OSError:
            logger.warning("Capture helper upgrade failed for %s", job.job_id, exc_info=True)
        target = await detect_target(runner, repo_path=repo_path, timeout=timeout_seconds, list_dir=list_dir)
        await run_build_stage(runner, repo_path=repo_path, scheme=target.scheme, simulator_id=simulator_ids[0],
                              timeout=timeout_seconds, container=target.container)
        if job_dir.exists():
            shutil.rmtree(job_dir)  # xcodebuild refuses an existing result bundle
        state["tests_ran"] = True
        try:
            # The simulator is rebooted and the tests run once more if it stops starting UI tests (run_test_stage).
            await run_test_stage(runner, repo_path=repo_path, scheme=target.scheme, simulator_id=simulator_ids[0],
                                 timeout=timeout_seconds, container=target.container, result_bundle=bundle)
        except TestStageError as err:
            state["error"] = str(err)[:300]

    try:
        await asyncio.wait_for(capture(), timeout=timeout_seconds)
    except asyncio.TimeoutError:
        state["error"] = f"time limit of {int(timeout_seconds)} s reached"
    except Exception as err:
        logger.warning("Screen captures %s stopped", job.job_id, exc_info=True)
        state["error"] = str(err)[:300] or type(err).__name__

    nodes = []
    if state["tests_ran"]:
        try:
            nodes = await export_screenshots(runner, result_bundle=bundle, output_dir=job_dir, base_url=base_url,
                                             job_id=job.job_id, timeout=120)
        except Exception:
            logger.warning("No screenshots exported for %s", job.job_id, exc_info=True)
    body = CapturesCallbackBody(outcome="failure" if state["error"] else "success", nodes=nodes, error=state["error"])
    try:
        await post_callback(job.callback_url, body)
    except Exception:
        logger.exception("Failed to post the captures callback for %s", job.job_id)
