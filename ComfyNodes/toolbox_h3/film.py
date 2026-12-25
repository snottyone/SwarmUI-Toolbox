"""Writes the film: H.264 + AAC in an mp4, the way SwarmUI saves its own videos."""

import io

import av
import torch

from PIL import Image

from . import timeline


def preview(images):
    """The first of these frames as ComfyUI's preview picture: (format, picture, longest side)."""
    array = (images[0, ..., :3].clamp(0, 1) * 255).round().to(torch.uint8).cpu().numpy()
    return ("JPEG", Image.fromarray(array), 512)


def encode(pieces, sound, crf, step=lambda: None):
    """The mp4 as bytes. pieces = the frames in order, in batches; sound = [channels, samples], or None for a film without a sound track; step() is called after every frame."""
    out = io.BytesIO()
    video, count = None, 0
    with av.open(out, mode="w", format="mp4") as container:
        audio = None if sound is None else container.add_stream("aac", rate=timeline.RATE, layout="mono" if sound.shape[0] == 1 else "stereo")

        def add_second(second):
            part = sound[:, second * timeline.RATE:(second + 1) * timeline.RATE].clamp(-1, 1).contiguous().numpy()
            if part.shape[-1]:
                frame = av.AudioFrame.from_ndarray(part, format="fltp", layout=audio.layout.name)
                frame.sample_rate, frame.pts = timeline.RATE, second * timeline.RATE
                container.mux(audio.encode(frame))

        for piece in pieces:
            for image in piece:
                array = (image[..., :3].clamp(0, 1) * 255).round().to(torch.uint8).cpu().numpy()
                if video is None:
                    video = container.add_stream("libx264", rate=timeline.FPS, options={"crf": str(crf)})
                    video.width, video.height, video.pix_fmt = array.shape[1], array.shape[0], "yuv420p"
                container.mux(video.encode(av.VideoFrame.from_ndarray(array, format="rgb24")))
                if audio and count % timeline.FPS == 0:
                    add_second(count // timeline.FPS)
                count += 1
                step()
        container.mux(video.encode(None))
        if audio:
            container.mux(audio.encode(None))
    return out.getvalue()
