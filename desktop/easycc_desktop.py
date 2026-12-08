import http.server
import json
import os
import re
import shutil
import sys
import threading
from functools import partial
from pathlib import Path
import webview

VERSION_RE = re.compile(r"^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.json$")
UUID_RE = re.compile(r"^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$")


def app_bundle_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS) / "dist-pc"
    return Path(__file__).resolve().parent.parent / "dist-pc"


def default_appdata_dir() -> Path:
    base = os.environ.get("APPDATA") or str(Path.home())
    return Path(base) / "easy-cc"


def default_portable_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent / "easy-cc-data"
    return Path(__file__).resolve().parent.parent / "easy-cc-data"


def config_file_path() -> Path:
    return default_appdata_dir() / "storage-config.json"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".wasm": "application/wasm",
        ".woff2": "font/woff2",
        ".svg": "image/svg+xml",
    }

    def log_message(self, format: str, *args: object) -> None:
        return


class EasyCcDesktopApi:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._window: webview.Window | None = None

    def attach_window(self, window: webview.Window) -> None:
        self._window = window

    def _read_config(self) -> dict | None:
        cfg_path = config_file_path()
        if not cfg_path.is_file():
            return None
        try:
            data = json.loads(cfg_path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("directory"):
                return data
        except Exception:
            return None
        return None

    def _write_config(self, mode: str, directory: Path) -> None:
        cfg_path = config_file_path()
        cfg_path.parent.mkdir(parents=True, exist_ok=True)
        self._atomic_write_text(
            cfg_path,
            json.dumps({"mode": mode, "directory": str(directory)}, ensure_ascii=False, indent=2),
        )

    def _active_dir(self) -> Path:
        cfg = self._read_config()
        if cfg and cfg.get("directory"):
            path = Path(cfg["directory"])
            path.mkdir(parents=True, exist_ok=True)
            return path
        path = default_appdata_dir()
        path.mkdir(parents=True, exist_ok=True)
        return path

    def _versions_dir(self, base: Path | None = None) -> Path:
        root = (base or self._active_dir()) / "resource-versions"
        root.mkdir(parents=True, exist_ok=True)
        return root

    def _validate_filename(self, name: str) -> None:
        if name != "active.json" and not VERSION_RE.match(name):
            raise ValueError("无效资料文件名")

    def _atomic_write_text(self, target: Path, text: str) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(f"{target.name}.tmp.{os.getpid()}")
        with open(tmp, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, target)
        with open(target, "r", encoding="utf-8", newline="") as verify_handle:
            if verify_handle.read() != text:
                raise IOError("文件写入后核对失败")

    def resource_read(self, name: str) -> dict:
        with self._lock:
            self._validate_filename(name)
            path = self._versions_dir() / name
            if not path.is_file():
                return {"text": None}
            return {"text": path.read_text(encoding="utf-8")}

    def resource_write(self, name: str, text: str) -> None:
        with self._lock:
            if not VERSION_RE.match(name):
                raise ValueError("无效资料文件名")
            json.loads(text)
            self._atomic_write_text(self._versions_dir() / name, text)

    def resource_active(self) -> dict:
        with self._lock:
            pointer = self._versions_dir() / "active.json"
            if not pointer.is_file():
                return {"version": None}
            version = json.loads(pointer.read_text(encoding="utf-8")).get("version")
            if version is not None and not UUID_RE.match(version):
                raise IOError("活动版本无效")
            return {"version": version}

    def resource_activate(self, version: str, expected: str | None) -> None:
        with self._lock:
            if not UUID_RE.match(version) or (expected is not None and not UUID_RE.match(expected)):
                raise ValueError("无效版本号")
            root = self._versions_dir()
            if not (root / f"{version}.json").is_file():
                raise FileNotFoundError("待激活版本不存在")
            pointer = root / "active.json"
            current = json.loads(pointer.read_text(encoding="utf-8")).get("version") if pointer.is_file() else None
            if expected != current:
                raise RuntimeError("活动版本已变化")
            self._atomic_write_text(pointer, json.dumps({"version": version}))

    def resource_discard(self, name: str) -> None:
        with self._lock:
            if not VERSION_RE.match(name):
                raise ValueError("无效资料文件名")
            root = self._versions_dir()
            pointer = root / "active.json"
            active = json.loads(pointer.read_text(encoding="utf-8")).get("version") if pointer.is_file() else None
            if f"{active}.json" == name:
                raise RuntimeError("不能删除活动版本")
            target = root / name
            if target.exists():
                target.unlink()

    def resource_storage_info(self) -> dict:
        with self._lock:
            cfg = self._read_config()
            root = self._versions_dir()
            usage = shutil.disk_usage(root)
            used = 0
            count = 0
            for item in root.iterdir():
                if item.is_file() and item.suffix == ".json":
                    used += item.stat().st_size
                    count += 1
            return {
                "usableSpaceBytes": usage.free,
                "totalSpaceBytes": usage.total,
                "usedByResourcesBytes": used,
                "fileCount": count,
                "customDirectory": str(self._active_dir()) if cfg and cfg.get("mode") != "appdata" else None,
            }

    def resource_prune(self, keep: list[str] | None = None) -> dict:
        with self._lock:
            root = self._versions_dir()
            protected = {"active.json"}
            if keep:
                protected.update(item for item in keep if isinstance(item, str) and item)
            pointer = root / "active.json"
            if pointer.is_file():
                active_ver = json.loads(pointer.read_text(encoding="utf-8")).get("version")
                if active_ver and UUID_RE.match(active_ver):
                    manifest_name = f"{active_ver}.json"
                    protected.add(manifest_name)
                    manifest_path = root / manifest_name
                    if manifest_path.is_file():
                        refs = json.loads(manifest_path.read_text(encoding="utf-8")).get("references") or {}
                        if isinstance(refs, dict):
                            protected.update(str(v) for v in refs.values() if v)
            deleted = 0
            freed = 0
            for item in root.iterdir():
                if item.is_file() and VERSION_RE.match(item.name) and item.name not in protected:
                    size = item.stat().st_size
                    item.unlink()
                    deleted += 1
                    freed += size
            return {"deletedCount": deleted, "freedBytes": freed}

    def get_storage_setup(self) -> dict:
        cfg = self._read_config()
        configured = cfg is not None
        directory = default_appdata_dir()
        usable = 0
        total = 0
        used = 0
        count = 0
        custom_dir = None
        try:
            info = self.resource_storage_info()
            directory = self._active_dir()
            usable = info["usableSpaceBytes"]
            total = info["totalSpaceBytes"]
            used = info["usedByResourcesBytes"]
            count = info["fileCount"]
            custom_dir = info["customDirectory"]
        except OSError:
            # Previously configured drive/path is unreachable (e.g. unplugged USB); prompt re-selection.
            configured = False
        return {
            "configured": configured,
            "mode": cfg.get("mode", "appdata") if cfg else "appdata",
            "directory": str(directory),
            "appDataDir": str(default_appdata_dir()),
            "portableDir": str(default_portable_dir()),
            "usableSpaceBytes": usable,
            "totalSpaceBytes": total,
            "usedByResourcesBytes": used,
            "fileCount": count,
            "customDirectory": custom_dir,
        }

    def set_storage_mode(self, mode: str) -> dict:
        if mode not in ("appdata", "portable", "custom"):
            raise ValueError("无效存储模式")
        old_dir = self._active_dir()
        if mode == "appdata":
            target = default_appdata_dir()
        elif mode == "portable":
            target = default_portable_dir()
        else:
            if not self._window:
                raise RuntimeError("窗口未就绪")
            dialog_type = getattr(webview, "FileDialog", None)
            folder_flag = dialog_type.FOLDER if dialog_type else webview.FOLDER_DIALOG
            picked = self._window.create_file_dialog(folder_flag, directory=str(old_dir))
            if not picked:
                return {"status": "cancelled", "setup": self.get_storage_setup()}
            target = Path(picked[0]).resolve()

        with self._lock:
            target.mkdir(parents=True, exist_ok=True)
            if target != old_dir:
                old_versions = old_dir / "resource-versions"
                new_versions = target / "resource-versions"
                if old_versions.is_dir() and not (new_versions / "active.json").is_file():
                    shutil.copytree(old_versions, new_versions, dirs_exist_ok=True)
                old_state = old_dir / "app-state.json"
                new_state = target / "app-state.json"
                if old_state.is_file() and not new_state.is_file():
                    shutil.copy2(old_state, new_state)
            self._write_config(mode, target)
            imported = self._read_app_state_unlocked(target)
        return {"status": "selected", "setup": self.get_storage_setup(), "appState": imported}

    def _read_app_state_unlocked(self, base: Path) -> dict | None:
        state_file = base / "app-state.json"
        if not state_file.is_file():
            return None
        try:
            data = json.loads(state_file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else None
        except Exception:
            return None

    def sync_app_state(self, payload: dict) -> None:
        with self._lock:
            if not isinstance(payload, dict):
                return
            cleaned = {str(k): str(v) for k, v in payload.items() if str(k).startswith("easy_cc_")}
            self._atomic_write_text(self._active_dir() / "app-state.json", json.dumps(cleaned, ensure_ascii=False))

    def load_app_state(self) -> dict | None:
        with self._lock:
            return self._read_app_state_unlocked(self._active_dir())

    def save_json_file(self, filename: str, text: str) -> dict:
        if not self._window:
            raise RuntimeError("窗口未就绪")
        dialog_type = getattr(webview, "FileDialog", None)
        save_flag = dialog_type.SAVE if dialog_type else webview.SAVE_DIALOG
        picked = self._window.create_file_dialog(
            save_flag,
            directory=str(self._active_dir()),
            save_filename=filename,
            file_types=("JSON Files (*.json)", "All files (*.*)"),
        )
        if not picked:
            return {"status": "cancelled"}
        out_path = Path(picked if isinstance(picked, str) else picked[0])
        self._atomic_write_text(out_path, text)
        return {"status": "saved"}


def main() -> None:
    bundle = app_bundle_dir()
    if not bundle.is_dir():
        raise FileNotFoundError(f"未找到前端构建目录：{bundle}")
    handler = partial(QuietHandler, directory=str(bundle))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()

    api = EasyCcDesktopApi()
    cfg = api._read_config()
    webview_storage = Path(cfg["directory"]) / "webview-data" if cfg and cfg.get("directory") else default_appdata_dir() / "webview-data"
    webview_storage.mkdir(parents=True, exist_ok=True)

    window = webview.create_window(
        "不咕鸟龙与地下城线下团辅助工具",
        f"http://127.0.0.1:{port}/index.html",
        js_api=api,
        width=1180,
        height=820,
        min_size=(390, 640),
    )
    api.attach_window(window)
    try:
        webview.start(private_mode=False, storage_path=str(webview_storage))
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
