"""Refresh the Console's reviewed Graphify connection snapshot from tracked CLOR code."""

import argparse
from collections import Counter, defaultdict
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = Path(__file__).with_name("snapshot.json")
VERSION = "0.9.127"
FOLDERS = ("apps", "packages/ops", "packages/ui/src", "server/src", "console/api/src", "console/web/src")
PRODUCTS = {
    "people": ("apps/people/src/", "server/src/routes/people.ts", "server/src/services/people/"),
    "attendance": ("apps/attendance/src/", "server/src/routes/attendance.ts", "server/src/routes/leave.ts"),
    "payroll": ("apps/payroll/src/", "server/src/routes/payroll.ts", "server/src/services/payroll/"),
    "books": ("apps/accounting/src/", "server/src/services/accounting/"),
    "admin": ("apps/admin/src/", "server/src/routes/account.ts"),
    "ops": ("packages/ops/", "server/src/routes/ops"),
    "console": ("console/web/src/", "console/api/src/"),
}
RELATIONS = {
    "imports": "Imports",
    "imports_from": "Imports",
    "dynamic_import": "Loads",
    "re_exports": "Re-exports",
    "calls": "Calls",
    "indirect_call": "May call",
}
IGNORED_FILE = re.compile(r"\.(test|spec)\.[^.]+$|(?:^|/)(?:__tests__|test|fixtures?)/")
ENTRY_POINT = re.compile(r"/(?:App|screens|index)\.[jt]sx?$|/routes/[^/]+\.ts$")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def extract(revision):
    with TemporaryDirectory(prefix="clor-graphify-") as temp:
        archive = git("archive", revision, *FOLDERS)
        subprocess.run(["tar", "-x", "-C", temp], input=archive, check=True)
        env = {
            **os.environ,
            "GRAPHIFY_BACKEND": "none",
            "GRAPHIFY_NO_AUTO_REFRESH": "1",
            "GRAPHIFY_QUERY_LOG_DISABLE": "1",
        }
        subprocess.run(
            ["uvx", "--from", f"graphifyy=={VERSION}", "graphify", "extract", ".", "--code-only", "--exclude", "package.json"],
            check=True, cwd=temp, env=env,
        )
        return json.loads((Path(temp) / "graphify-out" / "graph.json").read_text())


def project(graph, tracked):
    nodes = {node["id"]: node.get("source_file") for node in graph["nodes"]}
    edges = set()
    for edge in graph["links"]:
        relation = RELATIONS.get(edge["relation"])
        confidence = edge.get("confidence")
        if not relation or confidence not in ("EXTRACTED", "INFERRED"):
            continue
        source, target = nodes.get(edge["source"]), nodes.get(edge["target"])
        if not source or not target or source == target:
            continue
        if source not in tracked or target not in tracked or IGNORED_FILE.search(source) or IGNORED_FILE.search(target):
            continue
        edges.add((source, target, relation, confidence))
    return edges


def select_links(edges, roots):
    scoped = [edge for edge in edges if edge[0].startswith(roots) or edge[1].startswith(roots)]
    counts = Counter(path for source, target, *_ in scoped for path in (source, target) if path.startswith(roots))
    anchors = sorted(counts, key=lambda path: (not bool(ENTRY_POINT.search(path)), -counts[path], path))[:7]
    selected = {}
    around = defaultdict(list)
    for source, target, relation, confidence in sorted(scoped, key=lambda edge: (edge[3] != "EXTRACTED", edge[2] != "Imports", edge)):
        around[source].append((source, target, relation, confidence))
        around[target].append((source, target, relation, confidence))
    for anchor in anchors:
        for source, target, relation, confidence in around[anchor][:7]:
            selected.setdefault((source, target, relation), confidence)
    return [{"from": source, "to": target, "relation": relation, "confidence": confidence}
            for (source, target, relation), confidence in selected.items()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--graph", type=Path, help="Reuse graph.json extracted from the supplied revision.")
    parser.add_argument("--revision", default="HEAD")
    args = parser.parse_args()
    revision = git("rev-parse", "--verify", "--end-of-options", args.revision + "^{commit}").decode().strip()
    graph = json.loads(args.graph.read_text()) if args.graph else extract(revision)
    graph_metadata = graph["graph"]
    if graph_metadata.get("graphify_version") != VERSION or graph_metadata.get("schema_version") != 1:
        raise SystemExit(f"Expected Graphify {VERSION} with graph schema 1.")
    tracked = set(git("ls-tree", "-rz", "--name-only", revision, "--", *FOLDERS).decode().split("\0"))
    edges = project(graph, tracked)
    products = {name: {"links": select_links(edges, roots)} for name, roots in PRODUCTS.items()}
    if any(not product["links"] for product in products.values()):
        raise SystemExit("An app has no source links. Check the Graphify extraction before publishing.")
    snapshot = {"schema": 1, "graphifyVersion": VERSION, "revision": revision, "products": products}
    content = json.dumps(snapshot, indent=2) + "\n"
    if len(content.encode()) > 512 * 1024:
        raise SystemExit("The Graphify snapshot exceeds the Console file preview limit.")
    OUTPUT.write_text(content)
    print(", ".join(f"{name} {len(product['links'])}" for name, product in products.items()))


if __name__ == "__main__":
    main()
