"""保留原托盘图标构建入口，统一使用桌面项目的 SVG 和 Tauri 渲染器。"""

import subprocess
from pathlib import Path

if __name__ == "__main__":
    subprocess.run(["node", str(Path(__file__).with_name("build-icons.mjs")), "tray"], check=True)
