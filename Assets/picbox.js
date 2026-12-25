/** Pic box: a list of pictures per Swarm (Tools tab > Pic Box), with thumbnails, status label, note, big view and use as init.
 * Pictures come in from the ACDSee sender, or pasted paths (one per line) in the paste field. The list lives on the server
 * (Data/Toolbox_PicBox.json), the labels and model nicknames in the Toolbox setup. */
class PicBoxUI {
    constructor() {
        /** Items from the server. */
        this.items = [];
        /** Thumbnails already fetched: path -> data URL ('' = missing). */
        this.thumbs = {};
        /** Paths ticked. */
        this.checked = new Set();
        /** Paths with their info line open. */
        this.open = new Set();
        /** Status filter: null = all, '' = no label, else the word. */
        this.filter = null;
        /** Column layout: order, widths, row height, sort. */
        this.layout = { order: ['status', 'note', 'picture', 'added', 'actions'], widths: {}, row_height: 60, sort: 'added', sort_desc: true, view: 'list', format: 'Cards' };
        /** Column being dragged to a new place. */
        this.dragCol = null;
        /** Timer for saving the layout. */
        this.layoutTimer = null;
        this.loaded = false;
    }

    /** Column titles and default widths. */
    static get COLUMNS() {
        return {
            status: { title: 'Status', width: 90 },
            note: { title: 'Note', width: 300 },
            picture: { title: 'Picture', width: 290 },
            added: { title: 'Added', width: 100 },
            actions: { title: '', width: 340 }
        };
    }

    /** Builds the pic box inside the Toolbox entry of the Tools tab; the Toolbox's own buttons (Setup) go to the front of its bar. */
    build() {
        this.tool = getRequiredElementById('toolbox_tab');
        let toolboxButtons = this.tool.querySelector('.toolbox-tool');
        this.tool.classList.add('picbox-tool');
        this.tool.insertAdjacentHTML('beforeend', `
<div class="picbox-bar" id="picbox_bar">
    <button class="basic-button" id="picbox_remove" title="Take the ticked pictures out of the box (the files stay)">Remove ticked</button>
    <input type="text" id="picbox_paste" class="picbox-paste" placeholder="Paste picture paths here (one per line)" spellcheck="false">
    <label class="picbox-label">View <select id="picbox_view"><option value="list">List</option><option value="tiles">Tiles</option></select></label>
    <label class="picbox-label" id="picbox_rowheight_label">Row height <input type="range" class="picbox-range" id="picbox_rowheight" min="24" max="200" step="1"></label>
    <label class="picbox-label" id="picbox_format_label">Size <select id="picbox_format"><option>Cards</option><option>Small Cards</option><option>Big Cards</option><option>Thumbnails</option><option>Small Thumbnails</option><option>Big Thumbnails</option><option>Giant Thumbnails</option></select></label>
    <label class="picbox-label" id="picbox_sort_label">Sort <select id="picbox_sort"><option value="added">Added</option><option value="status">Status</option><option value="note">Note</option><option value="picture">Picture</option></select></label>
    <input type="text" id="picbox_find" class="picbox-find" placeholder="Filter..." spellcheck="false">
    <span id="picbox_chips" class="picbox-chips"></span>
    <button class="basic-button" id="picbox_reload" title="Read the list again">&#x21BB;</button>
    <span class="picbox-refresh-error" id="picbox_refresh_error"></span>
</div>
<div class="picbox-list" id="picbox_list"></div>`);
        if (toolboxButtons) {
            toolboxButtons.classList.add('picbox-toolbox-buttons');
            getRequiredElementById('picbox_bar').prepend(toolboxButtons);
        }
        getRequiredElementById('picbox_remove').addEventListener('click', () => this.removeChecked());
        getRequiredElementById('picbox_paste').addEventListener('paste', e => this.onPaste(e));
        getRequiredElementById('picbox_rowheight').addEventListener('input', e => {
            this.layout.row_height = parseInt(e.target.value);
            this.applyRowHeight();
            this.saveLayoutSoon();
        });
        getRequiredElementById('picbox_find').addEventListener('input', () => this.render());
        for (let [id, key] of [['picbox_view', 'view'], ['picbox_format', 'format'], ['picbox_sort', 'sort']]) {
            getRequiredElementById(id).addEventListener('change', e => {
                this.layout[key] = e.target.value;
                if (key == 'sort') {
                    this.layout.sort_desc = e.target.value == 'added';
                }
                this.saveLayoutSoon();
                this.render();
            });
        }
        getRequiredElementById('picbox_reload').addEventListener('click', () => this.load());
        getRequiredElementById('toolbox_tab_button').addEventListener('click', () => {
            if (!this.loaded) {
                this.load();
            }
            else {
                this.refresh();
            }
        });
        // While the tab is shown, new pictures (sent from ACDSee) and changes made in another browser show up by themselves.
        setInterval(() => {
            if (this.loaded && document.visibilityState == 'visible' && getRequiredElementById('toolbox_tab').classList.contains('active')) {
                this.refresh();
            }
        }, 5000);
        getRequiredElementById('picbox_list').addEventListener('focusout', () => {
            if (this.pendingItems) {
                setTimeout(() => this.applyPending(), 0);
            }
        });
    }

    /** What decides whether the list changed: paths, status, note, file there. */
    static signature(items) {
        return JSON.stringify(items.map(i => [i.path, i.status, i.note, i.exists]));
    }

    /** Reads the list again; draws only when it changed. While a note or label is being edited in the box, the new list waits
     * until that field is left, so typing isn't lost. A failed read shows in the bar and clears on the next good one. */
    refresh() {
        if (this.refreshing) {
            return;
        }
        this.refreshing = true;
        let status = getRequiredElementById('picbox_refresh_error');
        genericRequest('PicBoxList', {}, data => {
            this.refreshing = false;
            status.textContent = '';
            if (PicBoxUI.signature(data.items) == PicBoxUI.signature(this.pendingItems || this.items)) {
                return;
            }
            this.pendingItems = data.items;
            this.applyPending();
        }, 0, e => {
            this.refreshing = false;
            status.textContent = `List not updated: ${e}`;
        });
    }

    /** Puts a newly read list on screen, unless a field in the box has the keyboard. */
    applyPending() {
        if (!this.pendingItems) {
            return;
        }
        let active = document.activeElement;
        if (active && getRequiredElementById('picbox_list').contains(active) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(active.tagName) && active.type != 'checkbox') {
            return;
        }
        this.items = this.pendingItems;
        this.pendingItems = null;
        this.render();
    }

    /** Labels from the Toolbox setup. */
    labels() {
        return toolboxUI.settings?.picbox_labels || [];
    }

    /** Short model name from the setup, else the model name. */
    nick(model) {
        let found = (toolboxUI.settings?.model_nicks || []).find(n => n.model.toLowerCase() == `${model}`.toLowerCase());
        return found ? found.nick : model;
    }

    /** Reads list and layout from the server. */
    load() {
        genericRequest('PicBoxList', {}, data => {
            this.items = data.items;
            this.pendingItems = null;
            if (data.layout && data.layout.order) {
                this.layout = Object.assign(this.layout, data.layout);
                for (let id of Object.keys(PicBoxUI.COLUMNS)) {
                    if (!this.layout.order.includes(id)) {
                        this.layout.order.push(id);
                    }
                }
                this.layout.order = this.layout.order.filter(id => PicBoxUI.COLUMNS[id]);
                if (!PicBoxUI.COLUMNS[this.layout.sort]) {
                    this.layout.sort = 'added';  // the From column is gone (2026-12-22)
                }
            }
            getRequiredElementById('picbox_rowheight').value = this.layout.row_height;
            this.loaded = true;
            this.render();
        });
    }

    /** Stores the layout on the server, a moment after the last change. */
    saveLayoutSoon() {
        clearTimeout(this.layoutTimer);
        this.layoutTimer = setTimeout(() => genericRequest('PicBoxSaveLayout', { layout: this.layout }, () => {}), 800);
    }

    /** Width of a column. */
    width(id) {
        return this.layout.widths[id] || PicBoxUI.COLUMNS[id].width;
    }

    /** Grid columns: tick box, thumbnail, then the columns in their order. */
    gridTemplate() {
        return `24px calc(var(--picbox-rh) * 2.33) ` + this.layout.order.map(id => `${this.width(id)}px`).join(' ');
    }

    applyRowHeight() {
        this.tool.style.setProperty('--picbox-rh', `${this.layout.row_height}px`);
    }

    applyWidths() {
        let template = this.gridTemplate();
        for (let row of this.tool.querySelectorAll('.picbox-row')) {
            row.style.gridTemplateColumns = template;
        }
    }

    /** "R9 - 2026-12-09 - 14-40-35 nickname" (owner 2026-12-22): the PC the picture lives on (UNC server name up to its
     * first '-', upper case: R9-5090 -> R9, x3d -> X3D), the date and time from the start of the file name, the model's
     * nickname. A file name without that start shows the picture's date instead. */
    picName(item) {
        let pc = item.origin.split('-')[0].toUpperCase();
        let file = item.path.split(/[\\/]/).pop();
        let match = file.match(/^\d{4}-\d\d-\d\d - \d\d-\d\d-\d\d/);
        return `${pc} - ${match ? match[0] : item.date} ${this.nick(item.model)}`;
    }

    /** Value an item is sorted by for a column. */
    sortValue(item, id) {
        if (id == 'status') {
            let index = this.labels().findIndex(l => l.word == item.status);
            return index < 0 ? 999 : index;
        }
        if (id == 'note') { return item.note.toLowerCase(); }
        if (id == 'picture') { return this.picName(item).toLowerCase(); }
        return item.added;
    }

    /** The items shown: status filter, text filter, sort. */
    shown() {
        let find = getRequiredElementById('picbox_find').value.trim().toLowerCase();
        let list = this.items.filter(item => {
            if (this.filter !== null && item.status != this.filter) {
                return false;
            }
            if (find && !`${item.note} ${item.path} ${this.nick(item.model)} ${item.model} ${item.status}`.toLowerCase().includes(find)) {
                return false;
            }
            return true;
        });
        let id = this.layout.sort;
        list.sort((a, b) => {
            let x = this.sortValue(a, id), y = this.sortValue(b, id);
            let result = x < y ? -1 : x > y ? 1 : 0;
            return this.layout.sort_desc ? -result : result;
        });
        return list;
    }

    /** The filter chips: all, each label, no label, with counts. */
    renderChips() {
        let chips = getRequiredElementById('picbox_chips');
        chips.innerHTML = '';
        let add = (text, value, colour) => {
            let chip = document.createElement('span');
            chip.className = 'picbox-chip' + (this.filter === value ? ' picbox-chip-on' : '');
            chip.textContent = text;
            if (colour) {
                chip.style.background = colour;
                chip.style.color = PicBoxUI.textColour(colour);
            }
            chip.addEventListener('click', () => {
                this.filter = value;
                this.render();
            });
            chips.appendChild(chip);
        };
        add(`All ${this.items.length}`, null, null);
        for (let label of this.labels()) {
            add(`${label.word} ${this.items.filter(i => i.status == label.word).length}`, label.word, label.colour);
        }
        add(`no label ${this.items.filter(i => !i.status).length}`, '', null);
    }

    /** A picture's Swarm settings as readable HTML: prompt (and negative) first, then one "Name: value" per line,
     * names as Swarm's parameter list calls them, size and LoRAs put together. */
    static paramsHtml(params) {
        if (!params) {
            return '<i>No Swarm data in this picture.</i>';
        }
        let esc = ToolboxUI.esc;
        let name = key => (typeof getParamById == 'function' && getParamById(key)?.name) || key;
        let out = [];
        if (params.prompt) {
            out.push(`<div class="picbox-p-prompt"><b>Prompt:</b> ${esc(params.prompt)}</div>`);
        }
        if (params.negativeprompt) {
            out.push(`<div class="picbox-p-prompt"><b>Negative:</b> ${esc(params.negativeprompt)}</div>`);
        }
        let lines = [];
        if (params.width && params.height) {
            lines.push(`<b>Size:</b> ${esc(params.width)} x ${esc(params.height)}`);
        }
        if (Array.isArray(params.loras)) {
            let weights = params.loraweights || [];
            lines.push(`<b>LoRAs:</b> ${params.loras.map((l, i) => `${esc(l.split('/').pop())}${weights[i] !== undefined ? ` @ ${esc(weights[i])}` : ''}`).join(', ')}`);
        }
        let skip = ['prompt', 'negativeprompt', 'width', 'height', 'loras', 'loraweights'];
        for (let key of Object.keys(params)) {
            if (skip.includes(key)) {
                continue;
            }
            let value = params[key];
            if (Array.isArray(value)) {
                value = value.join(', ');
            }
            else if (value && typeof value == 'object') {
                value = JSON.stringify(value);
            }
            lines.push(`<b>${esc(name(key))}:</b> ${esc(value)}`);
        }
        out.push(`<div class="picbox-p-lines">${lines.map(l => `<div>${l}</div>`).join('')}</div>`);
        return out.join('');
    }

    /** Black or white text, whichever reads on the colour. */
    static textColour(hex) {
        let n = parseInt(hex.slice(1), 16);
        let lum = 0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255);
        return lum > 150 ? '#000' : '#fff';
    }

    /** Draws the list or the tiles. */
    render() {
        this.applyRowHeight();
        this.renderChips();
        let tiles = this.layout.view == 'tiles';
        getRequiredElementById('picbox_view').value = this.layout.view;
        getRequiredElementById('picbox_format').value = this.layout.format;
        getRequiredElementById('picbox_sort').value = this.layout.sort;
        getRequiredElementById('picbox_rowheight_label').style.display = tiles ? 'none' : '';
        getRequiredElementById('picbox_format_label').style.display = tiles ? '' : 'none';
        getRequiredElementById('picbox_sort_label').style.display = tiles ? '' : 'none';
        let list = getRequiredElementById('picbox_list');
        list.innerHTML = '';
        list.classList.toggle('picbox-tiles', tiles);
        let shown = this.shown();
        if (tiles) {
            this.renderTiles(list, shown);
            return;
        }
        list.appendChild(this.headerRow(shown));
        for (let item of shown) {
            let row = this.itemRow(item);
            list.appendChild(row);
            if (this.open.has(item.path)) {
                list.appendChild(this.infoRow(item));
            }
        }
        if (this.items.length == 0) {
            let empty = document.createElement('div');
            empty.className = 'picbox-empty';
            empty.textContent = 'No pictures yet. Send them from ACDSee, or paste their paths in the field above.';
            list.appendChild(empty);
        }
        this.applyWidths();
    }

    /** Tiles in Swarm's own browser looks (the Cards / Thumbnails formats of the Models tab). */
    renderTiles(list, shown) {
        let format = this.layout.format;
        if (this.items.length == 0) {
            let empty = document.createElement('div');
            empty.className = 'picbox-empty';
            empty.textContent = 'No pictures yet. Send them from ACDSee, or paste their paths in the field above.';
            list.appendChild(empty);
        }
        for (let item of shown) {
            let div = document.createElement('div');
            div.className = 'picbox-tile';
            let tick = document.createElement('input');
            tick.type = 'checkbox';
            tick.className = 'picbox-tile-tick';
            tick.checked = this.checked.has(item.path);
            tick.addEventListener('change', () => {
                if (tick.checked) { this.checked.add(item.path); } else { this.checked.delete(item.path); }
            });
            div.appendChild(tick);
            let img = document.createElement('img');
            img.className = 'image-block-img-inner';
            img.title = item.path;
            img.addEventListener('click', () => this.bigView(item));
            div.appendChild(img);
            this.fillThumb(item, img, div);
            let text = document.createElement('div');
            let label = this.labels().find(l => l.word == item.status);
            let tag = item.status ? `<span class="picbox-tag" style="background:${label ? label.colour : '#555'};color:${PicBoxUI.textColour(label ? label.colour : '#555555')}">${ToolboxUI.esc(item.status)}</span> ` : '';
            let line = `${ToolboxUI.esc(item.origin)} \u00b7 ${ToolboxUI.esc(item.date)} \u00b7 ${ToolboxUI.esc(this.nick(item.model))}`;
            if (format.includes('Cards')) {
                div.classList.add('model-block', 'model-block-hoverable');
                if (format.startsWith('Small')) { div.classList.add('model-block-small'); }
                else if (format.startsWith('Big')) { div.classList.add('model-block-big'); }
                text.className = 'model-descblock picbox-card-text';
                let buttons = this.cell(item, 'actions');
                buttons.className = 'picbox-tile-buttons';
                // the cards show the info already: no Info button (owner 2026-12-22); found by name, not position
                [...buttons.querySelectorAll('button')].filter(b => b.textContent == 'Info').forEach(b => b.remove());
                text.appendChild(buttons);
                text.insertAdjacentHTML('beforeend', `<div>${tag}<b>${ToolboxUI.esc(item.note)}</b></div><div>${ToolboxUI.esc(this.picName(item))}</div>` + PicBoxUI.paramsHtml(item.params));
            }
            else {
                div.classList.add('image-block', 'image-block-legacy');
                let factor = 8;
                if (format.startsWith('Big')) { factor = 15; div.classList.add('image-block-big'); }
                else if (format.startsWith('Giant')) { factor = 25; div.classList.add('image-block-giant'); }
                else if (format.startsWith('Small')) { factor = 5; div.classList.add('image-block-small'); }
                div.style.width = `${factor * 2.33 + 1}rem`;
                img.addEventListener('load', () => div.style.width = `${img.naturalWidth / img.naturalHeight * factor + 1}rem`);
                text.className = 'image-preview-text image-preview-text-small';
                text.innerHTML = `${tag}${ToolboxUI.esc(item.note || line)}`;
            }
            div.appendChild(text);
            list.appendChild(div);
        }
    }

    /** Puts the thumbnail into an img (tiles); missing files get a red box. */
    fillThumb(item, img, div) {
        let set = src => {
            if (src) {
                img.src = src;
            }
            else {
                div.classList.add('picbox-missing');
                img.alt = 'file not found';
            }
        };
        if (!item.exists) {
            set('');
        }
        else if (item.path in this.thumbs) {
            set(this.thumbs[item.path]);
        }
        else {
            genericRequest('PicBoxThumb', { path: item.path }, data => {
                this.thumbs[item.path] = data.missing ? '' : data.image;
                set(this.thumbs[item.path]);
            }, 0, e => {
                div.classList.add('picbox-missing');
                div.title = `${e}`;
            });
        }
    }

    /** Header: tick-all box, then titles that sort on click, move by drag, and get wider/narrower at their right edge. */
    headerRow(shown) {
        let row = document.createElement('div');
        row.className = 'picbox-row picbox-head';
        let all = document.createElement('input');
        all.type = 'checkbox';
        all.title = 'Tick all shown';
        all.checked = shown.length > 0 && shown.every(i => this.checked.has(i.path));
        all.addEventListener('change', () => {
            for (let item of shown) {
                if (all.checked) { this.checked.add(item.path); } else { this.checked.delete(item.path); }
            }
            this.render();
        });
        row.appendChild(all);
        row.appendChild(document.createElement('span'));
        for (let id of this.layout.order) {
            let cell = document.createElement('span');
            cell.className = 'picbox-hcell';
            cell.draggable = true;
            let arrow = this.layout.sort == id ? (this.layout.sort_desc ? ' \u25BC' : ' \u25B2') : '';
            // a blank keeps an untitled header (buttons column) as tall as the others, so its drag edge can be grabbed
            cell.textContent = (PicBoxUI.COLUMNS[id].title + arrow) || '\u00a0';
            if (id != 'actions') {
                cell.addEventListener('click', () => {
                    if (this.layout.sort == id) {
                        this.layout.sort_desc = !this.layout.sort_desc;
                    }
                    else {
                        this.layout.sort = id;
                        this.layout.sort_desc = id == 'added';
                    }
                    this.saveLayoutSoon();
                    this.render();
                });
            }
            cell.addEventListener('dragstart', e => {
                this.dragCol = id;
                e.dataTransfer.effectAllowed = 'move';
            });
            cell.addEventListener('dragover', e => e.preventDefault());
            cell.addEventListener('drop', e => {
                e.preventDefault();
                if (!this.dragCol || this.dragCol == id) {
                    return;
                }
                let order = this.layout.order.filter(c => c != this.dragCol);
                order.splice(order.indexOf(id), 0, this.dragCol);
                this.layout.order = order;
                this.dragCol = null;
                this.saveLayoutSoon();
                this.render();
            });
            let grip = document.createElement('span');
            grip.className = 'picbox-grip';
            grip.addEventListener('click', e => e.stopPropagation());
            grip.addEventListener('mousedown', e => {
                e.preventDefault();
                e.stopPropagation();
                let x0 = e.clientX, w0 = this.width(id);
                let move = ev => {
                    this.layout.widths[id] = Math.max(30, w0 + ev.clientX - x0);
                    this.applyWidths();
                };
                let up = () => {
                    document.removeEventListener('mousemove', move);
                    document.removeEventListener('mouseup', up);
                    this.saveLayoutSoon();
                };
                document.addEventListener('mousemove', move);
                document.addEventListener('mouseup', up);
            });
            cell.appendChild(grip);
            row.appendChild(cell);
        }
        return row;
    }

    /** One picture row. */
    itemRow(item) {
        let row = document.createElement('div');
        row.className = 'picbox-row';
        let tick = document.createElement('input');
        tick.type = 'checkbox';
        tick.checked = this.checked.has(item.path);
        tick.addEventListener('change', () => {
            if (tick.checked) { this.checked.add(item.path); } else { this.checked.delete(item.path); }
        });
        row.appendChild(tick);
        row.appendChild(this.thumbCell(item));
        for (let id of this.layout.order) {
            row.appendChild(this.cell(item, id));
        }
        return row;
    }

    /** The thumbnail; click = big view. Fetched once per page load. */
    thumbCell(item) {
        let box = document.createElement('div');
        box.className = 'picbox-thumb';
        let show = src => {
            box.innerHTML = '';
            if (!src) {
                box.classList.add('picbox-missing');
                box.textContent = 'file not found';
                return;
            }
            let img = document.createElement('img');
            img.src = src;
            img.title = item.path;
            img.addEventListener('click', () => this.bigView(item));
            box.appendChild(img);
        };
        if (!item.exists) {
            show('');
        }
        else if (item.path in this.thumbs) {
            show(this.thumbs[item.path]);
        }
        else {
            genericRequest('PicBoxThumb', { path: item.path }, data => {
                this.thumbs[item.path] = data.missing ? '' : data.image;
                show(this.thumbs[item.path]);
            }, 0, e => {
                box.classList.add('picbox-missing');
                box.textContent = 'no thumbnail';
                box.title = `${e}`;
            });
        }
        return box;
    }

    /** One column cell of a row. */
    cell(item, id) {
        let span = document.createElement('span');
        span.className = 'picbox-cell';
        if (id == 'status') {
            let select = document.createElement('select');
            select.className = 'picbox-status';
            let words = this.labels().map(l => l.word);
            let options = ['', ...words];
            if (item.status && !words.includes(item.status)) {
                options.push(item.status);
            }
            for (let word of options) {
                let option = document.createElement('option');
                option.value = word;
                option.textContent = word || '-';
                select.appendChild(option);
            }
            select.value = item.status;
            let paint = () => {
                let label = this.labels().find(l => l.word == select.value);
                select.style.background = label ? label.colour : '';
                select.style.color = label ? PicBoxUI.textColour(label.colour) : '';
            };
            paint();
            select.addEventListener('change', () => {
                item.status = select.value;
                paint();
                this.saveItem(item);
                this.renderChips();
            });
            span.appendChild(select);
        }
        else if (id == 'note') {
            let input = document.createElement('input');
            input.type = 'text';
            input.className = 'picbox-note';
            input.value = item.note;
            input.placeholder = 'note...';
            input.spellcheck = false;
            input.addEventListener('change', () => {
                item.note = input.value;
                this.saveItem(item);
            });
            input.addEventListener('keydown', e => {
                if (e.key == 'Enter') {
                    input.blur();
                }
            });
            span.appendChild(input);
        }
        else if (id == 'picture') {
            span.textContent = this.picName(item);
            span.title = item.path;
        }
        else if (id == 'added') {
            let d = new Date(item.added);
            span.textContent = isNaN(d) ? '' : `${d.getDate()} ${d.toLocaleString(undefined, { month: 'short' })} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
            span.title = item.added;
        }
        else if (id == 'actions' && item.exists) {
            let init = document.createElement('button');
            init.className = 'basic-button picbox-init';
            init.textContent = 'Use as init';
            init.addEventListener('click', () => this.useAsInit(item));
            span.appendChild(init);
            let reference = document.createElement('button');
            reference.className = 'basic-button picbox-init';
            let inPanel = () => typeof vsPanel != 'undefined' && vsPanel.hasPicture(item.path);
            let label = () => reference.textContent = inPanel() ? 'In panel \u2713' : 'To panel';
            label();
            reference.title = 'Adds the picture to the MoviePanel\'s project pictures; no clip changes, and you stay here. Only in an empty project it starts Clip 1 with it.';
            reference.addEventListener('click', async () => {
                await this.useAsReference(item);
                label();
            });
            span.appendChild(reference);
            let copy = document.createElement('button');
            copy.className = 'basic-button';
            copy.textContent = 'Copy path';
            copy.addEventListener('click', () => this.copyPath(item, copy));
            span.appendChild(copy);
            let info = document.createElement('button');
            info.className = 'basic-button';
            info.textContent = 'Info';
            info.title = item.has_metadata ? 'Show the picture\'s Swarm data' : 'This picture has no Swarm data';
            info.addEventListener('click', () => {
                if (this.open.has(item.path)) { this.open.delete(item.path); } else { this.open.add(item.path); }
                this.render();
            });
            span.appendChild(info);
        }
        return span;
    }

    /** The info line under a row: the picture's Swarm data. */
    infoRow(item) {
        let row = document.createElement('div');
        row.className = 'picbox-row picbox-inforow';
        row.appendChild(document.createElement('span'));
        let text = document.createElement('div');
        text.className = 'picbox-info';
        row.appendChild(text);
        if (item.params || !item.has_metadata) {
            text.innerHTML = PicBoxUI.paramsHtml(item.params);
            return row;
        }
        text.textContent = 'reading...';
        genericRequest('PicBoxImage', { path: item.path }, data => {
            let parsed = data.metadata ? JSON.parse(data.metadata) : {};
            text.textContent = parsed.raw_metadata || 'No Swarm data in this picture.';
        }, 0, e => {
            text.textContent = `${e}`;
        });
        return row;
    }

    /** Stores status and note of one item. */
    saveItem(item) {
        genericRequest('PicBoxUpdate', { path: item.path, status: item.status, note: item.note }, () => {});
    }

    /** Paste in the paste field: the pasted lines go to the server as paths. */
    onPaste(e) {
        e.preventDefault();
        let text = (e.clipboardData || window.clipboardData).getData('text');
        this.addPaths(text);
    }

    /** Sends paths to the server and shows what didn't go in. */
    addPaths(text) {
        if (!text.trim()) {
            return;
        }
        genericRequest('PicBoxAdd', { paths: text }, data => {
            let problems = [];
            if (data.already.length > 0) {
                problems.push(`Already in the box (${data.already.length}):\n${data.already.join('\n')}`);
            }
            if (data.failed.length > 0) {
                problems.push(`Not added (${data.failed.length}):\n${data.failed.join('\n')}`);
            }
            if (problems.length > 0) {
                showError(`Pic box: ${data.added} added.\n\n${problems.join('\n\n')}`);
            }
            this.load();
        });
    }

    /** Takes the ticked pictures out of the box. */
    removeChecked() {
        if (this.checked.size == 0) {
            showError('Pic box: nothing ticked.');
            return;
        }
        genericRequest('PicBoxRemove', { paths: [...this.checked].join('\n') }, () => {
            this.checked.clear();
            this.load();
        });
    }

    /** Swarm's own full view with the whole picture and its Swarm data. While it shows a box picture, the arrow keys
     * (and the toolbox's a/d) step through the box in the order shown, not through Swarm's batch/history
     * (owner 2026-12-22: big view "skips over to the preview q and shows the last gen"). */
    bigView(item, state = null) {
        this.bigPath = item.path;
        genericRequest('PicBoxImage', { path: item.path }, data => {
            if (this.bigPath != item.path) {
                return;
            }
            imageFullView.showImage(data.image, data.metadata || '');
            if (state) {
                imageFullView.pasteState(state);
            }
            this.bigSrc = data.image;
            let shown = this.shown();
            let index = shown.findIndex(i => i.path == item.path);
            getRequiredElementById('image_fullview_modal_counter').textContent = index == -1 ? '' : `${index + 1}/${shown.length} `;
        });
    }

    /** True when Swarm's full view is showing the box picture this box opened. */
    bigViewActive() {
        return !!this.bigPath && imageFullView.isOpen() && imageFullView.currentSrc == this.bigSrc;
    }

    /** Next/previous box picture in the full view; wraps at the ends like Swarm's own setting 'image shifting cycles'.
     * Returns false when the full view isn't showing a box picture (Swarm's own keys then apply). */
    stepBig(next) {
        if (!this.bigViewActive()) {
            return false;
        }
        let shown = this.shown();
        if (shown.length == 0) {
            return true;
        }
        let index = shown.findIndex(i => i.path == this.bigPath);
        let newIndex = index + (next ? 1 : -1);
        if (index == -1) {
            newIndex = 0;
        }
        else if (newIndex < 0 || newIndex >= shown.length) {
            let cycle = getUserSetting('ui.imageshiftingcycles', 'true');
            if (cycle != 'true' && cycle != 'only_arrows') {
                return true;
            }
            newIndex = (newIndex + shown.length) % shown.length;
        }
        if (newIndex != index) {
            this.bigView(shown[newIndex], imageFullView.copyState());
        }
        return true;
    }

    /** Arrow keys in the full view while it shows a box picture - runs before Swarm's own handler (capture phase). */
    onBigKey(e) {
        if (e.ctrlKey || e.altKey || e.metaKey || !['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) {
            return;
        }
        let target = e.target;
        if (target && (target.tagName == 'INPUT' || target.tagName == 'TEXTAREA' || target.tagName == 'SELECT' || target.isContentEditable)) {
            return;
        }
        if (this.stepBig(e.key == 'ArrowRight' || e.key == 'ArrowDown')) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }

    /** Puts the picture in Swarm's Init Image and switches that group on - what Swarm's own "Use As Init" button does. */
    useAsInit(item) {
        let initImageParam = document.getElementById('input_initimage');
        if (!initImageParam) {
            showError('Pic box: this Swarm page has no Init Image parameter.');
            return;
        }
        genericRequest('PicBoxImage', { path: item.path }, data => {
            fetch(data.image).then(r => r.blob()).then(blob => {
                let name = item.path.split(/[\\/]/).pop();
                let file = new File([blob], name, { type: blob.type || 'image/png' });
                let container = new DataTransfer();
                container.items.add(file);
                initImageParam.files = container.files;
                triggerChangeFor(initImageParam);
                toggleGroupOpen(initImageParam, true);
                let toggler = getRequiredElementById('input_group_content_initimage_toggle');
                toggler.checked = true;
                triggerChangeFor(toggler);
            });
        });
    }

    /** Hands the picture to the MoviePanel. Below that, only for a page without the panel: puts it in VideoStages as an uploaded image
     * reference in EVERY clip, first in the list.
     * Uploaded image references already in a clip are replaced (VideoStages keeps uploads only in page memory, so after a
     * page reload they are lost - this puts the picture back in one click). Other references stay as they are.
     * Writes VideoStages' own data field (input_videostages), which the extension re-reads every 200 ms. */
    useAsReference(item) {
        // owner 2026-12-22: "it sends the pic and me to the now open panel with the pic there" - the MoviePanel's rule decides where it goes
        if (typeof vsPanel != 'undefined') {
            return vsPanel.useAsReference(item.path);
        }
        let dataInput = document.getElementById('input_videostages');
        if (!dataInput) {
            showError('Pic box: this Swarm page has no VideoStages.');
            return;
        }
        let doc;
        try {
            doc = JSON.parse(dataInput.value);
        }
        catch (e) {
            showError('Pic box: VideoStages has no clip yet - add one first.');
            return;
        }
        if (!doc || !Array.isArray(doc.clips) || doc.clips.length == 0) {
            showError('Pic box: VideoStages has no clip yet - add one first.');
            return;
        }
        genericRequest('PicBoxImage', { path: item.path }, data => {
            let current;
            try {
                current = JSON.parse(dataInput.value);
            }
            catch (e) {
                showError('Pic box: VideoStages data changed meanwhile and could not be read - nothing set.');
                return;
            }
            let name = item.path.split(/[\\/]/).pop();
            let stamp = Date.now();
            current.clips.forEach((clip, index) => {
                let others = (clip.references || []).filter(r => !(r.kind == 'image' && r.source == 'Upload'));
                others.unshift({
                    id: `clip_reference_picbox_${stamp}_${index}`,
                    kind: 'image',
                    source: 'Upload',
                    uploadedMedia: { data: data.image, fileName: name },
                    includeSoundtrack: false,
                    mediaDurationSeconds: 0,
                    drivesClipLength: false,
                    mediaScale: 1,
                    startSeconds: 0,
                    lengthSeconds: 0
                });
                clip.references = others;
            });
            dataInput.value = JSON.stringify(current);
            triggerChangeFor(dataInput);
        });
    }

    /** Copies the picture's full path. Plain http pages get no navigator.clipboard, so the copy goes through a selected text field. */
    copyPath(item, button) {
        let field = document.createElement('textarea');
        field.value = item.path;
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.appendChild(field);
        field.select();
        let done = document.execCommand('copy');
        field.remove();
        if (!done) {
            showError('Pic box: the browser refused to copy the path.');
            return;
        }
        let text = button.textContent;
        button.textContent = 'Copied';
        setTimeout(() => button.textContent = text, 1500);
    }

    start() {
        this.build();
        document.addEventListener('keydown', e => this.onBigKey(e), true);
        sessionReadyCallbacks.push(() => {
            if (getRequiredElementById('toolbox_tab').classList.contains('active')) {
                this.load();
            }
        });
    }
}

let picBoxUI = new PicBoxUI();
picBoxUI.start();
