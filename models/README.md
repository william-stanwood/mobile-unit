# Models

| File | What | Input | Size |
|---|---|---|---|
| `yolov8n-oiv7-416.onnx` | YOLOv8n trained on Open Images V7, 601 classes. Default. | 416×416 | 14 MB |
| `yolov8n-oiv7-320.onnx` | Same weights, 320×320 input. Used with `?fast`. | 320×320 | 14 MB |
| `oiv7-classes.json` | Class index → Open Images label. | | |

## Where they came from

Exported from Ultralytics' published `yolov8n-oiv7.pt` (release assets v8.3.0) with:

```python
from ultralytics import YOLO
YOLO('yolov8n-oiv7.pt').export(format='onnx', imgsz=416, opset=17, simplify=True)
```

Output is `[1, 605, anchors]`: box centre x, centre y, width, height in input
pixels, then one sigmoid score per class. `js/yolo.js` decodes it.

## Licences

- **Model weights:** Ultralytics YOLOv8 models are released under
  **AGPL-3.0**. Shipping them in this public repo is fine under that licence,
  but a closed-source or commercial product would need an Ultralytics
  Enterprise licence or a differently licensed model.
- **Training data:** Open Images V7 annotations are CC BY 4.0 (Google).
- **Test photo** (`tests/fixtures/street.jpg`): Ultralytics sample image,
  shipped with the `ultralytics` package (AGPL-3.0).

## What the HUD uses

Only the classes in `OIV7_MAP` in `js/yolo.js` reach the HUD. Faces, heads,
eyes and other body-part classes are deliberately left out. Man, Woman, Boy and
Girl all become a plain PEDESTRIAN. Number plates are detected only so they can
be masked; nothing reads them.
