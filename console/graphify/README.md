# Console Graphify

Open **Explore → Graphify** to see CLOR's app flows, documents, diagrams, and walkthrough notebooks. The workflow diagrams use the Console's reviewed guides. The code connections come from a Graphify snapshot, with only linked file paths, relationship types, and confidence retained.

Refresh the snapshot from the current commit:

```sh
python3 console/graphify/build.py
```

The script uses `uvx` to run the pinned Graphify package against committed code in a temporary folder and disables model backends. Review the changes to `snapshot.json` and commit it with the relevant code change. The Console serves the snapshot through its protected file browser. No Graphify installation is needed on the Console server or the laptop viewing it.

The source revision appears next to the extracted connections. File links open the current repository, so a later file move can require refreshing the snapshot.
