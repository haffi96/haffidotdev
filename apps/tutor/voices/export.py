"""Build the three voice checkpoints offline for ONNX Runtime. No learner data."""
import json
from pathlib import Path
from urllib.request import urlretrieve

import onnx
import torch
from onnxruntime.transformers.float16 import convert_float_to_float16
from transformers import VitsModel, VitsTokenizer


def download(repo, revision, path, target):
    urlretrieve(f"https://huggingface.co/{repo}/resolve/{revision}/{path}", target)


out = Path("output")
out.mkdir(exist_ok=True)
for language, repo, revision, path in [
    ("farsi", "rhasspy/piper-voices", "496a42ec36e99a5b544de784a102fbbb35b9967d",
     "fa/fa_IR/ganji/medium/fa_IR-ganji-medium.onnx"),
    ("norse", "rhasspy/piper-voices", "496a42ec36e99a5b544de784a102fbbb35b9967d",
     "is/is_IS/bui/medium/is_IS-bui-medium.onnx"),
]:
    download(repo, revision, path, language + ".onnx")
    download(repo, revision, path + ".json", language + ".json")
    config = json.loads(Path(language + ".json").read_text())
    (out / (language + ".json")).write_text(json.dumps(config["phoneme_id_map"]))

# Despite the repository name the checkpoint architecture is VITS.
Path("latin").mkdir(exist_ok=True)
for file in ["model.safetensors", "config.json", "tokenizer_config.json", "special_tokens_map.json",
             "added_tokens.json", "vocab.json"]:
    download("Ken-Z/latin_SpeechT5", "85e420bef6d84de569530b28517e26c74cf4be0b", file, "latin/" + file)
(out / "latin.json").write_bytes(Path("latin/vocab.json").read_bytes())


class Latin(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.voice = VitsModel.from_pretrained("latin")
        self.voice.noise_scale_duration = 0.15

    def forward(self, ids, rate):
        self.voice.speaking_rate = rate
        return self.voice(ids).waveform


tokens = VitsTokenizer.from_pretrained("latin")("salve quid agis", return_tensors="pt")
with torch.no_grad():
    torch.onnx.export(
        Latin().eval(), (tokens.input_ids, torch.tensor(1.0)), "latin.onnx",
        input_names=["ids", "rate"], output_names=["waveform"], opset_version=17,
        dynamic_axes={"ids": {1: "length"}, "waveform": {1: "samples"}},
    )

for language in ["latin", "norse", "farsi"]:
    model = onnx.load(language + ".onnx")
    onnx.save(convert_float_to_float16(model, keep_io_types=True), out / (language + ".onnx"))
