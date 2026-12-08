import shutil
import subprocess
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DIST_PC = ROOT / "dist-pc"
ICON_SRC = ROOT / "android" / "app" / "src" / "main" / "launcher-source.png"
ICON_ICO = ROOT / "desktop" / "easycc.ico"
OUT_DIR = ROOT / "dist-pc-exe"
WORK_DIR = ROOT / "desktop" / "build"


def main() -> None:
    if not DIST_PC.is_dir():
        raise SystemExit("请先运行 npm run build:pc 生成 dist-pc")

    if ICON_SRC.is_file():
        img = Image.open(ICON_SRC).convert("RGBA")
        img.save(ICON_ICO, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    WORK_DIR.mkdir(parents=True, exist_ok=True)

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--windowed",
        "--name",
        "easy-cc-pc",
        "--distpath",
        str(OUT_DIR),
        "--workpath",
        str(WORK_DIR),
        "--specpath",
        str(WORK_DIR),
        "--add-data",
        f"{DIST_PC};dist-pc",
    ]
    if ICON_ICO.is_file():
        cmd.extend(["--icon", str(ICON_ICO)])
    cmd.append(str(ROOT / "desktop" / "easycc_desktop.py"))

    subprocess.run(cmd, check=True)
    exe_path = OUT_DIR / "easy-cc-pc.exe"
    if not exe_path.is_file():
        raise SystemExit("未生成 easy-cc-pc.exe")
    print(f"Built single-file EXE: {exe_path} ({exe_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
