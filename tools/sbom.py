"""Write an SPDX 2.3 JSON software bill of materials for the release files in a folder.

  python tools/sbom.py dist/verified
"""
import hashlib
import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
PINS = json.loads((ROOT / "tools" / "runtime.json").read_text(encoding="utf-8"))
folder = Path(sys.argv[1])


def pkg(spdx_id, name, version, license_, url, checksum=None, comment=None):
    p = {"SPDXID": spdx_id, "name": name, "versionInfo": version, "downloadLocation": url,
         "licenseConcluded": license_, "licenseDeclared": license_, "copyrightText": "NOASSERTION", "filesAnalyzed": False}
    if checksum:
        p["checksums"] = [{"algorithm": "SHA256", "checksumValue": checksum}]
    if comment:
        p["comment"] = comment
    return p


packages = [pkg("SPDXRef-App", "claude-code-appearance-manager", VERSION, "MIT", "https://github.com/OmarRez2/claude-code-appearance-manager")]
relationships = [{"spdxElementId": "SPDXRef-DOCUMENT", "relationshipType": "DESCRIBES", "relatedSpdxElement": "SPDXRef-App"}]
for target, pin in PINS["targets"].items():
    ref = "SPDXRef-Node-" + target
    packages.append(pkg(ref, "node", PINS["version"], "NOASSERTION", PINS["base"] + pin["file"], pin["sha256"],
                        f"Official Node.js archive for {target}; only the node binary and LICENSE are bundled."))
    relationships.append({"spdxElementId": "SPDXRef-App", "relationshipType": "CONTAINS", "relatedSpdxElement": ref})
packages.append(pkg("SPDXRef-WebView2SDK", "Microsoft.Web.WebView2", "1.0.4370.26", "BSD-3-Clause",
                    "https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4370.26",
                    "1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4", "Windows builds only (loader and .NET wrappers)."))
packages.append(pkg("SPDXRef-AppImageRuntime", "type2-runtime", "20251108", "MIT AND LGPL-2.1-only AND BSD-2-Clause",
                    "https://github.com/AppImage/type2-runtime/releases/tag/20251108", None, "AppImage builds only."))
relationships += [{"spdxElementId": "SPDXRef-App", "relationshipType": "CONTAINS", "relatedSpdxElement": r} for r in ("SPDXRef-WebView2SDK", "SPDXRef-AppImageRuntime")]
for i, f in enumerate(sorted(p for p in folder.iterdir() if p.is_file() and not p.name.endswith((".spdx.json", "-test.exe")) and p.name.startswith("claude-code-appearance-manager-"))):
    ref = f"SPDXRef-Artifact-{i}"
    packages.append(pkg(ref, f.name, VERSION, "NOASSERTION", "NOASSERTION", hashlib.sha256(f.read_bytes()).hexdigest()))
    relationships.append({"spdxElementId": ref, "relationshipType": "PACKAGE_OF", "relatedSpdxElement": "SPDXRef-App"})
doc = {"spdxVersion": "SPDX-2.3", "dataLicense": "CC0-1.0", "SPDXID": "SPDXRef-DOCUMENT",
       "name": f"claude-code-appearance-manager-{VERSION}", "documentNamespace": f"https://github.com/OmarRez2/claude-code-appearance-manager/spdx/{VERSION}-{uuid.uuid4()}",
       "creationInfo": {"created": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "creators": ["Tool: tools/sbom.py"]},
       "packages": packages, "relationships": relationships}
out = folder / f"claude-code-appearance-manager-{VERSION}.spdx.json"
out.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
print(out)
