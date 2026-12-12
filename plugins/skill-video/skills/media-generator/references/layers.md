# Transparency, layers, cut-outs and drawn guides (images)

## A transparent background

`--background transparent|opaque|auto` on a model that has it (`media.mjs models image`: `background …`; GPT Image
2.5 and 2.6, Nano Banana 3, Seedream 5.x, MAI 2.7, Qwen Image 2.1, Riverflow). The command refuses it on a model
without it, and a transparent background in JPEG (`--option output_format=png` or `webp`). Nano Banana 3 takes no
background setting with a painted area. The dashboard's composer shows « Background » under Ratio on those models;
Remove background sets it itself.

## Split into layers

`--tool layers` (Kie only): an image becomes its background and each element on a transparent layer of its own.

- Nano Banana 3 Layer Decomposition (recommended): the background rebuilt behind the elements, 3 to 6 layers
  (`--option num_layers=4`, Auto by default), each layer described if wanted (`--option layer_prompts="the sky
  <newline> the woman <newline> the dog"`, the background first, 3 to 6 lines: they set how many). Billed per layer
  returned, the background included ($0.02 a layer at 1K).
- Seedream 5.5 (up to 100 layers, `--option max_images`, `text_recognition` for text layers), 5.0 Pro and 5.0
  Flash: each layer named by the model. Areas to make layers of their own: `--option areas="the parrot: 330 274 641
  991; the title: 179 58 809 197"`, boxes in thousandths of the image (x1 y1 x2 y2), sent as `<bbox>` in its prompt.
  5.0 Pro and Flash decide how many layers: their price is unknown until done (`--accept-unknown`).
- The words (`--prompt`) are optional: what to separate.

The job keeps the layers (`layer-1.png`, the background, then the elements) and `out.png`, the picture they make,
first among its outputs (its tile, the tools and the timeline take it). `media.mjs layers <job>` lists them, the top
one first; `--set "<layer>: hide|show|reset|use=<version>|x=<px>|y=<px>|scale=<n>"` (several `--set`; `reset` puts a layer
back at its place and size) and `--order <layers,
the bottom one first>` change them and lay `out.png` again, free. The dashboard does the same in the viewer: the
Layers list (eye, drag to reorder, versions, ↺ back in place on a layer moved or resized), a layer moved or resized on
the picture.

**A layer made again**: `media.mjs image --layer <job>:<layer> --prompt "<what changes>"` (tool `edit-layer`, Nano
Banana 3 recommended, GPT Image 2.6, Seedream 5.5): the layer and the whole picture are sent, an element on a
transparent background, the background (layer 1) opaque. The result, brought to the canvas, becomes that layer's next
version (`layer-2-v2.png`), in use; `--set "2: use=1"` goes back to the first. It is a priced job of its own.

**Split when made**: `--layers <model|default>` on any image tool that makes a picture (not Upscale, Remove background,
the splits, the cut-outs, a GIF or an SVG), with `--layers-option key=value` for the split model's options: each
image made (a batch's too) gets a Split into layers job after it, that waits for it; the estimate and the user's yes
are for both. Nano Banana 3 makes no layers by itself on Kie or OpenRouter: the split is always this second step.
Its layered SVG (Google's) is offered by neither router; GPT Image 2.6 makes SVGs (`--option output_format=svg`).

## Cut-outs

- **Cut out objects** (`--tool cut-out`, Kie, Nano Banana 3 Segment): one transparent image per object named
  (`--option objects="the dog <newline> the bike"`, 6 at most; the main subject when none), at its place or centered
  (`--option placement=centered`). Or circle the object on a copy of the image (`--in marks=<the copy with a red box
  or circle>`): it goes as its marked image.
- **Cut out detected objects** (`--tool cut-out-detected`, Kie, free, done here): `media.mjs segments <image>` lists
  the objects Grok finds, each its number; `--field objects=0,2` cuts those out with Grok's masks, rougher edges.
- Remove background (Recraft on Kie) cuts out the main subject.

## Drawn guides (spatial control)

- **Custom edit's marks**: `--in marks=<the image drawn on>` (arrows, boxes, notes) says where and what to change.
  With `--in overlay=<the strokes alone, on a clear picture of the same size>` and GPT Image 2.6 on Kie, the strokes go
  as its markup, laid over the first image (OpenAI's way); on other models the drawn copy goes as an image the prompt
  names. The dashboard's drawing dialog saves both.
- **A painted area** (Inpaint): sent apart as a mask on the models that take one (Nano Banana 3 white, GPT Image 2.6
  clear, Ideogram black), or Grok's objects picked (`--segments`): `references/video-tools.md`.
- **Areas** for a split (Seedream): above.
