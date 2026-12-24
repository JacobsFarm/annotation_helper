"""Prediction on GPUs without CUDA, through ONNX Runtime with Windows ML or DirectML.

PyTorch cannot use an AMD or Intel GPU on Windows. ONNX Runtime can, so with the DirectML
package set a `.pt` model is exported to ONNX once and run from there. Windows ML offers
the GPU maker's own provider where Windows has one; DirectML is what always works.

Training and click-to-segment stay on PyTorch, and therefore on the CPU.
"""

from __future__ import annotations

import hashlib
import importlib
import os
import shutil
import sys
import tempfile
from functools import cache
from pathlib import Path
from typing import Any

DML = "DmlExecutionProvider"
CPU = "CPUExecutionProvider"


@cache
def enabled() -> bool:
    """Whether this install can use DirectML and has no CUDA device to prefer."""
    try:
        import onnxruntime  # noqa: PLC0415 - only the DirectML set has it
        import torch  # noqa: PLC0415
    except ImportError:
        return False
    return DML in onnxruntime.get_available_providers() and not torch.cuda.is_available()


def prepare(model: Any, model_file: Path) -> Any:
    """The same model on the GPU, or the model as it was when that cannot be done."""
    if model_file.suffix.lower() != ".pt" or not enabled():
        return model
    try:
        from ultralytics import YOLO  # noqa: PLC0415

        _install_sessions()
        return YOLO(str(_exported(model_file)), task=model.task)
    except Exception as exc:  # export supports fewer model types than inference does
        print(f"DirectML unavailable for {model_file.name}, using the CPU: {exc}", file=sys.stderr)
        return model


def _exported(model_file: Path) -> Path:
    """The ONNX export of this exact file, made once and kept."""
    from ultralytics import YOLO  # noqa: PLC0415

    digest = hashlib.sha256(model_file.read_bytes()).hexdigest()[:16]
    root = os.environ.get("ANNOTATION_HELPER_CACHE") or tempfile.gettempdir()
    folder = Path(root) / "onnx" / digest
    exported = folder / "model.onnx"
    if not exported.is_file():
        # Exported from a copy: ultralytics writes beside its input, and the user's model
        # folder is not ours to write in.
        with tempfile.TemporaryDirectory() as work:
            copy = Path(shutil.copy2(model_file, Path(work) / "model.pt"))
            result = Path(YOLO(str(copy)).export(format="onnx", verbose=False))
            folder.mkdir(parents=True, exist_ok=True)
            shutil.move(result, exported)
    return exported


@cache
def _vendor_devices() -> tuple[Any, ...]:
    """GPU devices of the providers Windows ML can add. Empty leaves DirectML."""
    try:
        import onnxruntime as ort  # noqa: PLC0415

        bootstrap = importlib.import_module(
            "winui3.microsoft.windows.applicationmodel.dynamicdependency.bootstrap"
        )
        # NONE: a missing Windows App Runtime must not open an install dialog.
        with bootstrap.initialize(options=bootstrap.InitializeOptions.NONE):
            winml = importlib.import_module("winui3.microsoft.windows.ai.machinelearning")
            catalog = winml.ExecutionProviderCatalog.get_default()
            names = []
            for provider in catalog.find_all_providers():
                if provider.name == "WebGpuExecutionProvider":  # experimental
                    continue
                try:
                    provider.ensure_ready_async().get()
                    ort.register_execution_provider_library(provider.name, provider.library_path)
                    names.append(provider.name)
                except Exception as exc:
                    print(f"Windows ML provider {provider.name} unavailable: {exc}", file=sys.stderr)
        return tuple(
            device
            for device in (ort.get_ep_devices() if names else [])
            if device.ep_name in names and str(device.device.type).endswith("GPU")
        )[:1]
    except Exception as exc:  # no Windows App Runtime, or an older Windows
        print(f"Windows ML unavailable, using DirectML: {exc}", file=sys.stderr)
        return ()


@cache
def _install_sessions() -> None:
    """Ultralytics offers no way to name a provider, so its sessions are made here."""
    import onnxruntime as ort  # noqa: PLC0415

    original = ort.InferenceSession

    def session(path_or_bytes, sess_options=None, providers=None, **kwargs):
        options = sess_options or ort.SessionOptions()
        devices = _vendor_devices()
        if devices:
            try:
                options.add_provider_for_devices(list(devices), {})
                return original(path_or_bytes, sess_options=options, **kwargs)
            except Exception as exc:
                print(f"Windows ML could not open the model, using DirectML: {exc}", file=sys.stderr)
                options = ort.SessionOptions()
        # DirectML supports neither memory patterns nor parallel execution.
        options.enable_mem_pattern = False
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        return original(path_or_bytes, sess_options=options, providers=[DML, CPU], **kwargs)

    ort.InferenceSession = session
