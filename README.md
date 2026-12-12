# Toolbox

SwarmUI extension with a set of small helpers. Every one can be switched on and off in **Tools tab > Toolbox > Setup**.

## Restart button

A **↻** button between Generate's arrow button and Stop, the same size and colour as Stop. Generate gets narrower by that width (less half a character, so "Gene" isn't cramped) and shows "Gene" over "rate".

Click: stops the image being made (like Stop) and starts Generate Forever again. When nothing is running, it just starts Generate Forever.

## Keys

On the Generate page and in the full view:

| Key | Does |
|---|---|
| a / d | previous / next image |
| s | star / unstar |
| q | delete |
| x x | delete (double tap within half a second) |
| e | stop |

Delete works like Swarm's own Delete button, with its "are you sure" question if that is on in your User Settings; Shift skips the question, as in Swarm.

The keys don't work while you type in a field, with Ctrl/Alt held, or while another popup is open. They are **off** to start with: switch off the same keys of any other extension first, or both fire.

## Prompt edit mode in the negative box

A **✎** button at the bottom right of the negative prompt box turns that box into an edit box. It gets an amber frame, and Swarm's syntax suggestions and completion work in it as in the prompt box. Use it to prepare changes to the prompt while Generate Forever runs, without touching the prompt.

- Your negative prompt is kept aside, and all images made meanwhile still use it.
- The edit box starts empty. The Setup option "Edit starts with a copy of the prompt" fills it with the prompt instead.
- **✎** again or **Ctrl+Enter** ends edit mode: the negative prompt comes back as it was, and the edit text is dropped (copy what you need first).
- **↑** (left of ✎, only in edit mode) puts the edit text into the prompt box, replacing the prompt, and ends edit mode.
- Plain Enter does nothing in edit mode, except picking a suggestion from Swarm's list.
- A page reload during edit mode puts the negative prompt back too (it is kept in the browser while editing).

## Lock for the previews bar

The bar between the picture and the previews on its right can't be dragged. It stays where it is. Its place is measured from the window's right edge, so a smaller or larger window changes the picture's width, not the previews'.

## Variables

**Pairs**: two variables that get two texts in random order, per image. To start with: `<var:L>` and `<var:R>` with "on the left side" and "on the right side".

`bob <var:L>, alice <var:R>` puts them on opposite sides, randomly. Pairs are added and edited in Setup.

**Colours**:
- `<var:c1>` is a random main colour.
- `<var:c2>` is a colour that goes with it.

Both come from `colours.txt` in the extension folder: one main colour per line, `Name: combines with a, b, c.`.

The switched-on names are in Swarm's suggestions when you type `<var:`.

Same image seed, same picks. The prompt and the negative prompt get the same values. A `<setvar>` of the same name in the prompt wins.

## Edit autocomplete file

Opens the autocomplete word list chosen in User Settings > AutoComplete > Source in a popup. The popup is moved by its title bar and resized from its corner, and remembers both. Save writes the file and refreshes Swarm's parameter values, so the new words are in use at once.

Settings are kept in `Data/Toolbox.json`.

## Install

Clone it into SwarmUI's extension folder:

```
cd SwarmUI/src/Extensions
git clone https://github.com/snottyone/SwarmUI-Toolbox
```

Then restart SwarmUI (it builds the extension on start). Updates come through Server → Extensions → Update like any other extension.

Swarm has no extension hooks for some of this, so the toolbox wraps Swarm's own code there: the `var` tag (variables) and `getGenInput` (edit mode). A Swarm update that changes those may need a toolbox update.

## License

MIT
