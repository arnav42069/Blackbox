"""Release identity served by the running backend."""
import re
from importlib.metadata import PackageNotFoundError, version
from importlib.resources import files


def release_info():
    try:
        number = version("blackbox-local")
    except PackageNotFoundError:
        number = "0.1.0"
    stamp = files("blackbox").joinpath("BUILD_COMMIT")
    revision = stamp.read_text(encoding="ascii").strip() if stamp.is_file() else ""
    return {"version": number, "commit": revision if re.fullmatch(r"[0-9a-f]{40}", revision) else None}
