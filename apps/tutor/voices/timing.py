"""Expose the frame counts already used by each VITS decoder, without changing inference."""
from pathlib import Path

import onnx
from onnx import TensorProto, helper

for path in Path("output").glob("*.onnx"):
    model = onnx.load(path)
    graph = model.graph
    # These pinned checkpoints each round the predicted duration once per token.
    duration, = [node.output[0] for node in graph.node if node.op_type == "Ceil"]
    graph.node.append(helper.make_node("Cast", [duration], ["frames"], to=TensorProto.FLOAT))
    graph.output.append(helper.make_tensor_value_info("frames", TensorProto.FLOAT, [1, 1, "tokens"]))
    onnx.save(model, path)
