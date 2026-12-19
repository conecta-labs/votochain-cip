"""Exporta el OpenAPI real de FastAPI a docs/openapi.yaml.

Uso:
    python -m app.scripts.export_openapi [ruta_salida]
"""

import sys
from pathlib import Path

import yaml

from app.main import app


def main() -> None:
    default_path = Path(__file__).resolve().parents[3] / "docs" / "openapi.yaml"
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else default_path
    spec = app.openapi()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(
        yaml.safe_dump(spec, sort_keys=False, allow_unicode=True, width=120),
        encoding="utf-8",
    )
    schemas = spec.get("components", {}).get("schemas", {})
    print(f"OpenAPI exportado: {output} ({len(spec['paths'])} paths, {len(schemas)} schemas)")


if __name__ == "__main__":
    main()
