/** Toolbox: restart button (stop + Generate Forever), image keys, prompt edit mode in the negative box, lock for the previews bar,
 * left/right pair and colour variables (filled on the server), autocomplete file editor, pic box. Own bottom tab "Toolbox" with the Setup button. */
class ToolboxUI {
    constructor() {
        /** Setup from the server. Every feature waits until it is loaded. */
        this.settings = null;
        /** True while the negative box is the edit box. */
        this.editing = false;
        /** The negative prompt kept aside while editing. */
        this.savedNeg = '';
        /** Time of the last x press, for the double tap. */
        this.lastX = 0;
        /** Generate button width before the restart button took its share (0 = not measured yet). */
        this.genWidth = 0;
    }

    /** localStorage key of the negative prompt kept aside, so a page reload during edit mode doesn't lose it. */
    static get SAVED_NEG_KEY() { return 'toolbox_saved_negative'; }

    /** Reads a remembered value (this browser only). */
    static recall(key) {
        try {
            return JSON.parse(localStorage.getItem(key));
        }
        catch (e) {
            return null;
        }
    }

    /** Remembers a value (this browser only). Null removes it. */
    static remember(key, value) {
        try {
            if (value === null) {
                localStorage.removeItem(key);
            }
            else {
                localStorage.setItem(key, JSON.stringify(value));
            }
        }
        catch (e) {
        }
    }

    /** HTML-escapes a text for attribute values. */
    static esc(text) {
        return `${text ?? ''}`.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    }

    // ---------- Tools tab entry and popups ----------

    /** Adds the Toolbox bottom tab (built like LLM Enhancer's), its Setup button and the two popups. */
    build() {
        let nav = getRequiredElementById('bottombartabcollection');
        let content = getRequiredElementById('t2i_bottom_bar_content');
        let li = document.createElement('li');
        li.className = 'nav-item';
        li.setAttribute('role', 'presentation');
        li.innerHTML = `<a class="nav-link translate" data-bs-toggle="tab" href="#toolbox_tab" id="toolbox_tab_button" aria-selected="false" tabindex="-1" role="tab">Toolbox</a>`;
        nav.appendChild(li);
        let pane = document.createElement('div');
        pane.className = 'tab-pane genpage-bottom-tab';
        pane.id = 'toolbox_tab';
        pane.setAttribute('role', 'tabpanel');
        pane.innerHTML = `
<div class="toolbox-tool">
    <button class="basic-button" id="toolbox_setup_button">Setup</button>
</div>`;
        content.appendChild(pane);
        let navLink = li.querySelector('a');
        if (typeof genTabLayout !== 'undefined' && genTabLayout) {
            let tab = new MovableGenTab(navLink, genTabLayout);
            genTabLayout.managedTabs.push(tab);
            if (genTabLayout.managedTabContainers.length > 0) {
                tab.contentElem.style.height = '100%';
                tab.contentElem.style.width = '100%';
                if (!genTabLayout.managedTabContainers.includes(tab.contentElem.parentElement)) {
                    genTabLayout.managedTabContainers.push(tab.contentElem.parentElement);
                }
                tab.update();
                tab.navElem.addEventListener('click', () => browserUtil.makeVisible(tab.contentElem));
                genTabLayout.reapplyPositions();
            }
        }
        document.body.insertAdjacentHTML('beforeend', this.setupModalHtml() + this.autocompleteModalHtml() + this.coloursModalHtml());
        for (let tabButton of document.querySelectorAll('#toolbox_setup_modal .toolbox-setup-tab')) {
            tabButton.addEventListener('click', e => {
                e.preventDefault();
                this.showSetupTab(tabButton.dataset.page);
            });
        }
        this.showSetupTab('generate');
        getRequiredElementById('toolbox_setup_button').addEventListener('click', () => this.openSetup());
        // Two Swarm popups can't be open at once (the first keeps the keyboard), so Setup steps aside while the editor is open
        // and comes back as it was left (typed changes kept, nothing saved) when the editor closes.
        getRequiredElementById('toolbox_autocomplete_button').addEventListener('click', () => {
            this.setupAside = true;
            $('#toolbox_setup_modal').modal('hide');
            this.openAutocomplete();
        });
        $('#toolbox_ac_modal').on('hidden.bs.modal', () => {
            if (this.setupAside) {
                this.setupAside = false;
                $('#toolbox_setup_modal').modal('show');
            }
        });
        getRequiredElementById('toolbox_setup_save').addEventListener('click', () => this.saveSetup());
        getRequiredElementById('toolbox_setup_cancel').addEventListener('click', () => $('#toolbox_setup_modal').modal('hide'));
        getRequiredElementById('toolbox_pair_add').addEventListener('click', () => this.addPairRow({ name_a: '', text_a: '', name_b: '', text_b: '', name_c: '', on: true, own: true }));
        getRequiredElementById('toolbox_colours_button').addEventListener('click', () => {
            this.setupAside = true;
            $('#toolbox_setup_modal').modal('hide');
            this.openColours();
        });
        $('#toolbox_col_modal').on('hidden.bs.modal', () => {
            if (this.setupAside) {
                this.setupAside = false;
                $('#toolbox_setup_modal').modal('show');
            }
        });
        getRequiredElementById('toolbox_col_save').addEventListener('click', () => this.saveColours());
        getRequiredElementById('toolbox_col_cancel').addEventListener('click', () => $('#toolbox_col_modal').modal('hide'));
        this.hookMovableBox('toolbox_col_modal', 'toolbox_col_box');
        getRequiredElementById('toolbox_label_add').addEventListener('click', () => this.addSimpleRow('toolbox_labels_body', { word: '', colour: '#555555' }, ['word', 'colour']));
        getRequiredElementById('toolbox_nick_add').addEventListener('click', () => this.addSimpleRow('toolbox_nicks_body', { model: '', nick: '' }, ['model', 'nick']));
        getRequiredElementById('toolbox_ac_save').addEventListener('click', () => this.saveAutocomplete());
        getRequiredElementById('toolbox_ac_cancel').addEventListener('click', () => $('#toolbox_ac_modal').modal('hide'));
        this.hookMovableBox('toolbox_ac_modal', 'toolbox_ac_box');
    }

    /** Shows one page of the Setup popup. */
    showSetupTab(page) {
        for (let tabButton of document.querySelectorAll('#toolbox_setup_modal .toolbox-setup-tab')) {
            tabButton.classList.toggle('active', tabButton.dataset.page == page);
        }
        for (let pageDiv of document.querySelectorAll('#toolbox_setup_modal .toolbox-setup-page')) {
            pageDiv.style.display = pageDiv.dataset.page == page ? '' : 'none';
        }
    }

    /** Markup of the Setup popup (Swarm's modal markup). */
    setupModalHtml() {
        let row = (id, label, title) => `<div class="toolbox-row" title="${ToolboxUI.esc(title)}"><input type="checkbox" id="${id}"><label for="${id}">${label}</label></div>`;
        return `<div class="modal" tabindex="-1" role="dialog" id="toolbox_setup_modal"><div class="modal-dialog modal-lg" role="document"><div class="modal-content">
            <div class="modal-header toolbox-setup-header"><h5 class="modal-title">Toolbox Setup</h5><button class="basic-button toolbox-ac-big" id="toolbox_autocomplete_button">Edit autocomplete file</button></div>
            <ul class="nav nav-tabs toolbox-setup-tabs">
                <li class="nav-item"><a class="nav-link toolbox-setup-tab" data-page="generate" href="#">Generate</a></li>
                <li class="nav-item"><a class="nav-link toolbox-setup-tab" data-page="prompt" href="#">Prompt</a></li>
                <li class="nav-item"><a class="nav-link toolbox-setup-tab" data-page="picbox" href="#">Pic Box</a></li>
                <li class="nav-item"><a class="nav-link toolbox-setup-tab" data-page="movie" href="#">Movie Panel</a></li>
            </ul>
            <div class="modal-body toolbox-modal-body">
                <div class="toolbox-setup-page" data-page="generate">
                ${row('toolbox_restart_button_on', '&#x21BB; button between Generate and Stop', 'Stops the image being made and starts Generate Forever again. Nothing running: starts Generate Forever.')}
                ${row('toolbox_keys_on', 'Keys: a / d previous / next image, s star, q delete, x delete (double tap), e stop', 'Not while typing in a field or with Ctrl/Alt held. Switch off the same keys of other extensions, or both fire.')}
                ${row('toolbox_stop_restore_on', 'After Stop, the last chosen picture comes back', 'When Stop (Swarm\'s Stop, the e key or the restart button) ends an image that was showing in the centre, the picture chosen before it is shown and chosen again, instead of the half-done one. With no picture before it, the next image\'s first preview takes the centre.')}
                ${row('toolbox_delete_fallback_on', 'A picture stays chosen after deleting the top or bottom one', 'When Swarm can\'t move in the direction set in User Settings (Delete Image Behavior) because the deleted picture was the first or last, the picture on the other side is chosen. Arrow keys and image shifting are not changed.')}
                ${row('toolbox_lock_bar_on', 'Lock the bar between the picture and the previews', 'The bar can\'t be dragged; its place stays as it is.')}
                </div>
                <div class="toolbox-setup-page" data-page="prompt">
                ${row('toolbox_prompt_edit_on', '&#x270E; edit button in the negative prompt box', 'The negative box becomes an edit box; the button or Ctrl+Enter ends it and the negative prompt comes back. Images keep the negative prompt while you edit.')}
                <div class="toolbox-sub">${row('toolbox_prompt_edit_copy', 'Edit starts with a copy of the prompt', 'Off: the edit box starts empty.')}</div>
                ${row('toolbox_bracket_check_on', 'Red frame around the prompt box while &lt; and &gt; don\'t match', 'With a missing &gt; Swarm fills in no wildcards from there on and says nothing: the model gets the tags as text.')}
                ${row('toolbox_colours_on', 'Colours: &lt;var:c1&gt; a main colour, &lt;var:c2&gt; a colour that goes with it', 'Picked per image from the colour list.')}
                <div class="toolbox-sub"><button class="basic-button" id="toolbox_colours_button" title="The main colours and the colours that go with each. Your list is kept beside the Toolbox setup, an update of the extension does not touch it.">Edit colour list</button></div>
                ${row('toolbox_pairs_on', 'Pairs: two variables get the two texts in random order, per image', 'Eg &lt;var:LR&gt; and &lt;var:RL&gt;: one gets the first text, the other the second, or the other way round. &lt;var:dir&gt; gets one of the two texts, rolled by itself. Capitals in a name do not count.')}
                <table class="toolbox-pairs toolbox-vars">
                    <thead><tr><th title="The row is in use">On</th><th>Variable</th><th>Text</th><th>Variable</th><th>Text</th><th title="Optional: a third variable that gets one of the two texts, rolled by itself">Either one</th><th></th></tr></thead>
                    <tbody id="toolbox_pairs_body"></tbody>
                </table>
                <button class="basic-button" id="toolbox_pair_add">Add pair</button>
                </div>
                <div class="toolbox-setup-page" data-page="picbox">
                <h6 class="toolbox-section">Pic Box status labels</h6>
                <table class="toolbox-pairs">
                    <thead><tr><th>Word</th><th>Colour</th><th></th></tr></thead>
                    <tbody id="toolbox_labels_body"></tbody>
                </table>
                <button class="basic-button" id="toolbox_label_add">Add label</button>
                <h6 class="toolbox-section">Pic Box model nicknames</h6>
                <div class="toolbox-hint">Model name as the Pic Box shows it now (without folder and .safetensors), and the short name to show instead.</div>
                <table class="toolbox-pairs toolbox-nicks">
                    <thead><tr><th>Model</th><th>Nickname</th><th></th></tr></thead>
                    <tbody id="toolbox_nicks_body"></tbody>
                </table>
                <button class="basic-button" id="toolbox_nick_add">Add nickname</button>
                </div>
                <div class="toolbox-setup-page" data-page="movie">
                <h6 class="toolbox-section">Film archive folder</h6>
                <div class="toolbox-hint">The folder this Swarm's output is archived to, as this Swarm's PC reaches it. It holds raw and Starred like the output folder does. A film that is no longer in the output folder is looked for there, at the same path. Empty: no archive.</div>
                <input type="text" class="auto-text" id="toolbox_film_archive" style="width:100%" spellcheck="false" autocomplete="off">
                </div>
            </div>
            <div class="modal-footer">
                <span class="modal_error_bottom" id="toolbox_setup_error"></span>
                <button type="button" class="btn btn-primary basic-button" id="toolbox_setup_save">Save</button>
                <button type="button" class="btn btn-secondary basic-button" id="toolbox_setup_cancel">Cancel</button>
            </div>
        </div></div></div>`;
    }

    /** Markup of the autocomplete file editor popup: moved by its title bar, resized from its corner. */
    autocompleteModalHtml() {
        return `<div class="modal" tabindex="-1" role="dialog" id="toolbox_ac_modal"><div class="modal-dialog toolbox-movable-dialog" role="document"><div class="modal-content toolbox-movable-content">
            <div class="modal-header toolbox-drag"><h5 class="modal-title">Edit Autocomplete File</h5></div>
            <div class="modal-body toolbox-movable-body">
                <div class="toolbox-hint" id="toolbox_ac_path"></div>
                <textarea id="toolbox_ac_text" class="auto-text auto-text-block toolbox-ac-text" spellcheck="false"></textarea>
            </div>
            <div class="modal-footer">
                <span class="modal_error_bottom" id="toolbox_ac_error"></span>
                <button type="button" class="btn btn-primary basic-button" id="toolbox_ac_save">Save</button>
                <button type="button" class="btn btn-secondary basic-button" id="toolbox_ac_cancel">Cancel</button>
            </div>
        </div></div></div>`;
    }

    /** Markup of the colour list editor popup (owner 2026-12-25: "we also give them the color variable with no option to define them, that
     * won't work"): as the autocomplete editor, with a size and place of its own. */
    coloursModalHtml() {
        return `<div class="modal" tabindex="-1" role="dialog" id="toolbox_col_modal"><div class="modal-dialog toolbox-movable-dialog" role="document"><div class="modal-content toolbox-movable-content">
            <div class="modal-header toolbox-drag"><h5 class="modal-title">Edit Colour List</h5></div>
            <div class="modal-body toolbox-movable-body">
                <div class="toolbox-hint">One main colour per line: <b>Name: combines with a, b, c.</b> &lt;var:c1&gt; is a random main colour, &lt;var:c2&gt; one of its "combines with" colours. Lines starting with # are skipped.</div>
                <div class="toolbox-hint" id="toolbox_col_path"></div>
                <textarea id="toolbox_col_text" class="auto-text auto-text-block toolbox-ac-text" spellcheck="false"></textarea>
            </div>
            <div class="modal-footer">
                <span class="modal_error_bottom" id="toolbox_col_error"></span>
                <button type="button" class="btn btn-primary basic-button" id="toolbox_col_save">Save</button>
                <button type="button" class="btn btn-secondary basic-button" id="toolbox_col_cancel">Cancel</button>
            </div>
        </div></div></div>`;
    }

    /** Opens the colour list editor: the user's own list, or the one that comes with the extension while there is none. */
    openColours() {
        genericRequest('ToolboxGetColours', {}, data => {
            getRequiredElementById('toolbox_col_path').textContent = data.own ? data.path : `The list that comes with the Toolbox. Save keeps yours as ${data.path}`;
            getRequiredElementById('toolbox_col_text').value = data.text;
            getRequiredElementById('toolbox_col_error').textContent = '';
            this.placeMovableBox('toolbox_col_modal', 'toolbox_col_box');
            $('#toolbox_col_modal').modal('show');
        }, 0, e => {
            showError(e);
            if (this.setupAside) {
                this.setupAside = false;
                $('#toolbox_setup_modal').modal('show');
            }
        });
    }

    /** Saves the colour list; it is in use from the next image on. */
    saveColours() {
        let error = getRequiredElementById('toolbox_col_error');
        error.textContent = 'saving...';
        genericRequest('ToolboxSaveColours', { text: getRequiredElementById('toolbox_col_text').value }, () => {
            error.textContent = '';
            $('#toolbox_col_modal').modal('hide');
        }, 0, e => {
            error.textContent = e;
        });
    }

    /** One row of the pairs table. */
    addPairRow(pair) {
        let tr = document.createElement('tr');
        tr.dataset.own = pair.own ? '1' : ''; // kept as it came: a row from before 2026-12-25 keeps rolling as it did
        tr.innerHTML = `<td><input type="checkbox" data-field="on" title="This row is in use"${pair.on === false ? '' : ' checked'}></td>
            <td><input type="text" class="auto-text toolbox-pair-name" data-field="name_a" value="${ToolboxUI.esc(pair.name_a)}" spellcheck="false"></td>
            <td><input type="text" class="auto-text" data-field="text_a" value="${ToolboxUI.esc(pair.text_a)}" spellcheck="false"></td>
            <td><input type="text" class="auto-text toolbox-pair-name" data-field="name_b" value="${ToolboxUI.esc(pair.name_b)}" spellcheck="false"></td>
            <td><input type="text" class="auto-text" data-field="text_b" value="${ToolboxUI.esc(pair.text_b)}" spellcheck="false"></td>
            <td><input type="text" class="auto-text toolbox-pair-name" data-field="name_c" value="${ToolboxUI.esc(pair.name_c || '')}" spellcheck="false" title="Optional: a third variable that gets one of the two texts, rolled by itself. Alone it is one random pick; beside the other two it does not follow their order."></td>
            <td><button class="basic-button toolbox-pair-remove" title="Remove this row">&times;</button></td>`;
        tr.querySelector('.toolbox-pair-remove').addEventListener('click', () => tr.remove());
        getRequiredElementById('toolbox_pairs_body').appendChild(tr);
    }

    /** One row of a two-field table (pic box labels: word + colour picker; nicknames: model + nick). */
    addSimpleRow(bodyId, values, fields) {
        let tr = document.createElement('tr');
        tr.innerHTML = fields.map(f => f == 'colour'
            ? `<td><input type="color" data-field="colour" value="${ToolboxUI.esc(values.colour)}"></td>`
            : `<td><input type="text" class="auto-text" data-field="${f}" value="${ToolboxUI.esc(values[f])}" spellcheck="false"></td>`).join('')
            + `<td><button class="basic-button toolbox-pair-remove" title="Remove this row">&times;</button></td>`;
        tr.querySelector('.toolbox-pair-remove').addEventListener('click', () => tr.remove());
        getRequiredElementById(bodyId).appendChild(tr);
    }

    /** The rows of a table as objects. */
    readRows(bodyId) {
        let rows = [];
        for (let tr of getRequiredElementById(bodyId).querySelectorAll('tr')) {
            let row = {};
            for (let input of tr.querySelectorAll('input')) {
                row[input.dataset.field] = input.value;
            }
            rows.push(row);
        }
        return rows;
    }

    /** Opens the Setup popup with the current setup. */
    openSetup() {
        genericRequest('ToolboxGetSettings', {}, data => {
            let s = data.settings;
            getRequiredElementById('toolbox_restart_button_on').checked = s.restart_button;
            getRequiredElementById('toolbox_keys_on').checked = s.keys;
            getRequiredElementById('toolbox_prompt_edit_on').checked = s.prompt_edit;
            getRequiredElementById('toolbox_prompt_edit_copy').checked = s.prompt_edit_copy;
            getRequiredElementById('toolbox_bracket_check_on').checked = s.bracket_check;
            getRequiredElementById('toolbox_lock_bar_on').checked = s.lock_previews_bar;
            getRequiredElementById('toolbox_delete_fallback_on').checked = s.delete_fallback;
            getRequiredElementById('toolbox_stop_restore_on').checked = s.stop_restore;
            getRequiredElementById('toolbox_colours_on').checked = s.colours_on;
            getRequiredElementById('toolbox_pairs_on').checked = s.pairs_on;
            getRequiredElementById('toolbox_pairs_body').innerHTML = '';
            for (let pair of s.pairs) {
                this.addPairRow(pair);
            }
            getRequiredElementById('toolbox_labels_body').innerHTML = '';
            for (let label of s.picbox_labels || []) {
                this.addSimpleRow('toolbox_labels_body', label, ['word', 'colour']);
            }
            getRequiredElementById('toolbox_nicks_body').innerHTML = '';
            for (let nick of s.model_nicks || []) {
                this.addSimpleRow('toolbox_nicks_body', nick, ['model', 'nick']);
            }
            getRequiredElementById('toolbox_film_archive').value = s.film_archive || '';
            getRequiredElementById('toolbox_setup_error').textContent = '';
            $('#toolbox_setup_modal').modal('show');
        }, 0, e => showError(e));
    }

    /** Saves the Setup popup. */
    saveSetup() {
        let pairs = [];
        for (let tr of getRequiredElementById('toolbox_pairs_body').querySelectorAll('tr')) {
            let pair = { own: tr.dataset.own == '1' };
            for (let input of tr.querySelectorAll('input')) {
                pair[input.dataset.field] = input.type == 'checkbox' ? input.checked : input.value;
            }
            pairs.push(pair);
        }
        let settings = {
            restart_button: getRequiredElementById('toolbox_restart_button_on').checked,
            keys: getRequiredElementById('toolbox_keys_on').checked,
            prompt_edit: getRequiredElementById('toolbox_prompt_edit_on').checked,
            prompt_edit_copy: getRequiredElementById('toolbox_prompt_edit_copy').checked,
            bracket_check: getRequiredElementById('toolbox_bracket_check_on').checked,
            lock_previews_bar: getRequiredElementById('toolbox_lock_bar_on').checked,
            delete_fallback: getRequiredElementById('toolbox_delete_fallback_on').checked,
            stop_restore: getRequiredElementById('toolbox_stop_restore_on').checked,
            colours_on: getRequiredElementById('toolbox_colours_on').checked,
            pairs_on: getRequiredElementById('toolbox_pairs_on').checked,
            pairs: pairs,
            picbox_labels: this.readRows('toolbox_labels_body'),
            model_nicks: this.readRows('toolbox_nicks_body'),
            film_archive: getRequiredElementById('toolbox_film_archive').value
        };
        let error = getRequiredElementById('toolbox_setup_error');
        error.textContent = 'saving...';
        genericRequest('ToolboxSaveSettings', { settings: settings }, data => {
            error.textContent = '';
            $('#toolbox_setup_modal').modal('hide');
            this.apply(data.settings);
        }, 0, e => {
            error.textContent = e;
        });
    }

    /** Opens the autocomplete file editor. */
    openAutocomplete() {
        genericRequest('ToolboxGetAutocomplete', {}, data => {
            getRequiredElementById('toolbox_ac_path').textContent = data.path;
            getRequiredElementById('toolbox_ac_text').value = data.text;
            getRequiredElementById('toolbox_ac_error').textContent = '';
            this.placeMovableBox('toolbox_ac_modal', 'toolbox_ac_box');
            $('#toolbox_ac_modal').modal('show');
        }, 0, e => {
            showError(e);
            if (this.setupAside) {
                this.setupAside = false;
                $('#toolbox_setup_modal').modal('show');
            }
        });
    }

    /** Saves the autocomplete file, then refreshes Swarm's parameter values (which reloads the word list). */
    saveAutocomplete() {
        let error = getRequiredElementById('toolbox_ac_error');
        error.textContent = 'saving...';
        genericRequest('ToolboxSaveAutocomplete', { text: getRequiredElementById('toolbox_ac_text').value }, () => {
            error.textContent = '';
            $('#toolbox_ac_modal').modal('hide');
            refreshParameterValues(true);
        }, 0, e => {
            error.textContent = e;
        });
    }

    /** Puts a movable popup where and how big it was last time (first time: 80% of the window, centred), kept inside the window. */
    placeMovableBox(modalId, key) {
        let dialog = document.querySelector(`#${modalId} .modal-dialog`);
        let content = dialog.querySelector('.modal-content');
        let box = ToolboxUI.recall(key) || {};
        let width = Math.min(box.width || window.innerWidth * 0.8, window.innerWidth - 20);
        let height = Math.min(box.height || window.innerHeight * 0.8, window.innerHeight - 20);
        let left = box.left ?? (window.innerWidth - width) / 2;
        let top = box.top ?? (window.innerHeight - height) / 2;
        left = Math.max(0, Math.min(left, window.innerWidth - 100));
        top = Math.max(0, Math.min(top, window.innerHeight - 50));
        content.style.width = `${Math.max(300, width)}px`;
        content.style.height = `${Math.max(200, height)}px`;
        dialog.style.left = `${left}px`;
        dialog.style.top = `${top}px`;
    }

    /** Makes a popup movable by its title bar and resizable from its corner; size and position are remembered under its own key. */
    hookMovableBox(modalId, key) {
        let modal = getRequiredElementById(modalId);
        let dialog = modal.querySelector('.modal-dialog');
        let content = dialog.querySelector('.modal-content');
        let header = dialog.querySelector('.modal-header');
        let save = () => {
            if (!modal.classList.contains('show') || content.offsetWidth == 0) {
                return;
            }
            ToolboxUI.remember(key, { left: dialog.offsetLeft, top: dialog.offsetTop, width: content.offsetWidth, height: content.offsetHeight });
        };
        header.addEventListener('mousedown', e => {
            if (e.button != 0) {
                return;
            }
            let startX = e.clientX, startY = e.clientY, startLeft = dialog.offsetLeft, startTop = dialog.offsetTop;
            let move = ev => {
                dialog.style.left = `${Math.max(0, Math.min(startLeft + ev.clientX - startX, window.innerWidth - 100))}px`;
                dialog.style.top = `${Math.max(0, Math.min(startTop + ev.clientY - startY, window.innerHeight - 50))}px`;
            };
            let up = () => {
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
                save();
            };
            document.addEventListener('mousemove', move);
            document.addEventListener('mouseup', up);
            e.preventDefault();
        });
        let timer = null;
        new ResizeObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(save, 300);
        }).observe(content);
    }

    // ---------- Setup -> features ----------

    /** Loads the setup from the server. */
    load() {
        genericRequest('ToolboxGetSettings', {}, data => this.apply(data.settings));
    }

    /** Switches every feature on or off as the setup says. */
    apply(settings) {
        if (!settings) {
            return;
        }
        this.settings = settings;
        if (typeof picBoxUI != 'undefined' && picBoxUI.loaded) {
            picBoxUI.render();
        }
        this.applyRestartButton();
        this.applyPromptEdit();
        this.applyBracketCheck();
        this.applyBarLock();
    }

    // ---------- Restart button ----------

    /** Shows or removes the restart button; Generate gives up the button's width and shows 'Gene' over 'rate'. */
    applyRestartButton() {
        let gen = getRequiredElementById('alt_generate_button');
        let stop = getRequiredElementById('alt_interrupt_button');
        let button = document.getElementById('toolbox_restart_button');
        if (!this.settings.restart_button) {
            if (button) {
                button.remove();
                gen.style.width = '';
                if (gen.innerHTML.trim() == 'Gene<br>rate') {
                    gen.innerHTML = 'Generate';
                }
            }
            return;
        }
        if (!button) {
            button = document.createElement('button');
            button.id = 'toolbox_restart_button';
            button.className = 'alt-prompt-buttons interrupt-button alt-interrupt toolbox-restart-button';
            button.title = 'Stop the image being made and start Generate Forever again';
            button.innerHTML = '&#x21BB;';
            button.classList.toggle('interrupt-button-none', stop.classList.contains('interrupt-button-none'));
            button.addEventListener('click', () => this.restart());
            stop.before(button);
            // same look as Stop: dimmed while nothing runs, like Stop
            new MutationObserver(() => button.classList.toggle('interrupt-button-none', stop.classList.contains('interrupt-button-none'))).observe(stop, { attributes: true, attributeFilter: ['class'] });
            // Swarm writes 'Generate' back when a tool is picked in the Tools tab
            new MutationObserver(() => this.splitGenerateText()).observe(gen, { childList: true, characterData: true, subtree: true });
        }
        this.sizeButtons();
    }

    /** 'Generate' -> 'Gene' over 'rate' while the restart button is there. */
    splitGenerateText() {
        let gen = getRequiredElementById('alt_generate_button');
        if (document.getElementById('toolbox_restart_button') && gen.innerHTML.trim() == 'Generate') {
            gen.innerHTML = 'Gene<br>rate';
        }
    }

    /** Restart button as wide as Stop; Generate narrower by exactly that width. Waits until the buttons are visible to measure them. */
    sizeButtons() {
        let gen = getRequiredElementById('alt_generate_button');
        let stop = getRequiredElementById('alt_interrupt_button');
        let button = document.getElementById('toolbox_restart_button');
        if (!button) {
            return;
        }
        if (gen.offsetWidth == 0 || stop.offsetWidth == 0) {
            setTimeout(() => this.sizeButtons(), 500);
            return;
        }
        if (!this.genWidth) {
            gen.style.width = '';
            if (gen.innerHTML.trim() == 'Gene<br>rate') {
                gen.innerHTML = 'Generate';
            }
            this.genWidth = gen.offsetWidth;
        }
        let stopWidth = stop.offsetWidth;
        button.style.width = `${stopWidth}px`;
        // owner 2026-12-11: "the generate button needs to be a tad broader" - 0.5rem more than the original width minus Stop's
        gen.style.width = `calc(${Math.max(this.genWidth - stopWidth, 20)}px + 0.5rem)`;
        this.splitGenerateText();
    }

    /** Stops the running image (like a click on Stop) and starts Generate Forever again once the stop went through. Nothing running: starts Generate Forever. */
    restart() {
        let stop = getRequiredElementById('alt_interrupt_button');
        let startForever = () => {
            if (!isGeneratingForever) {
                toggleGenerateForever();
            }
        };
        if (stop.classList.contains('interrupt-button-none')) {
            startForever();
            return;
        }
        mainGenHandler.doInterrupt();
        getSession(startForever);
    }

    // ---------- Keys ----------

    /** The image the keys act on: the full view's when it is open, else the main one. */
    static targetImage() {
        if (imageFullView.isOpen()) {
            return { src: imageFullView.currentSrc, metadata: imageFullView.currentMetadata, full: true };
        }
        return { src: currentImgSrc, metadata: currentMetadataVal, full: false };
    }

    /** Deletes the image, exactly as Swarm's own Delete button does (its 'are you sure' question included; Shift skips it, as in Swarm). */
    static deleteImage() {
        let target = ToolboxUI.targetImage();
        if (!target.src || target.src.startsWith('data:')) {
            return;
        }
        let def = buttonsForImage(getImageFullSrc(target.src), target.src, target.metadata, !target.full).find(b => b.label == 'Delete');
        if (def) {
            def.onclick(null);
        }
    }

    /** Stars or unstars the image, as Swarm's Star button does. */
    static starImage() {
        let target = ToolboxUI.targetImage();
        if (!target.src || target.src.startsWith('data:')) {
            return;
        }
        toggleStar(getImageFullSrc(target.src), target.src);
    }

    /** a d s q x e on the Generate page and in the full view - not while typing, not with Ctrl/Alt/Win, not in other popups or the image editor. */
    onKey(e) {
        if (!this.settings || !this.settings.keys || e.repeat || e.ctrlKey || e.altKey || e.metaKey) {
            return;
        }
        let key = (e.key || '').toLowerCase();
        if (!['a', 'd', 's', 'q', 'x', 'e'].includes(key)) {
            return;
        }
        let target = e.target;
        if (target && (target.tagName == 'INPUT' || target.tagName == 'TEXTAREA' || target.tagName == 'SELECT' || target.isContentEditable)) {
            return;
        }
        let fullView = imageFullView.isOpen();
        if (!fullView && (document.querySelector('.modal.show') || !isVisible(getRequiredElementById('main_image_area')))) {
            return;
        }
        if (typeof imageEditor != 'undefined' && imageEditor && imageEditor.active) {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (key == 'a' || key == 'd') {
            if (typeof picBoxUI == 'undefined' || !picBoxUI.stepBig(key == 'd')) {
                shiftToNextImagePreview(key == 'd', fullView, true);
            }
        }
        else if (key == 's') {
            ToolboxUI.starImage();
        }
        else if (key == 'q') {
            ToolboxUI.deleteImage();
        }
        else if (key == 'x') {
            let now = Date.now();
            if (now - this.lastX <= 500) {
                this.lastX = 0;
                ToolboxUI.deleteImage();
            }
            else {
                this.lastX = now;
            }
        }
        else if (key == 'e') {
            getRequiredElementById('alt_interrupt_button').click();
        }
    }

    // ---------- Red frame for unmatched < > in the prompt ----------

    /** Whether every < has its > (and the other way round), nested tags included. */
    static bracketsMatch(text) {
        let depth = 0;
        for (let char of text) {
            if (char == '<') {
                depth++;
            }
            else if (char == '>') {
                depth--;
                if (depth < 0) {
                    return false;
                }
            }
        }
        return depth == 0;
    }

    /** Starts watching the prompt box (once) and shows the present state. */
    applyBracketCheck() {
        let prompt = getRequiredElementById('alt_prompt_textbox');
        if (!this.bracketWatch) {
            this.bracketWatch = () => prompt.classList.toggle('toolbox-brackets-wrong', !!this.settings.bracket_check && !ToolboxUI.bracketsMatch(prompt.value));
            prompt.addEventListener('input', this.bracketWatch);
            prompt.addEventListener('change', this.bracketWatch);
        }
        this.bracketWatch();
    }

    // ---------- Prompt edit mode in the negative box ----------

    /** Shows or removes the edit button in the negative box (ending edit mode first when it is switched off). */
    applyPromptEdit() {
        let neg = getRequiredElementById('alt_negativeprompt_textbox');
        let button = document.getElementById('toolbox_edit_button');
        if (!this.settings.prompt_edit) {
            if (this.editing) {
                this.endEdit();
            }
            if (button) {
                button.remove();
                document.getElementById('toolbox_copy_button')?.remove();
                neg.classList.remove('toolbox-has-edit-button');
            }
            return;
        }
        if (button) {
            return;
        }
        // The negative box is the last thing in its container: the button sits in the container's bottom right corner, over the box.
        let boxes = neg.parentElement;
        boxes.classList.add('toolbox-boxes');
        button = document.createElement('button');
        button.id = 'toolbox_edit_button';
        button.className = 'basic-button toolbox-edit-button';
        button.title = 'Edit mode: the negative box becomes an edit box (images keep the negative prompt). Click again or Ctrl+Enter to end it.';
        button.innerHTML = '&#x270E;';
        button.addEventListener('click', e => {
            e.preventDefault();
            if (this.editing) {
                this.endEdit();
            }
            else {
                this.startEdit();
            }
        });
        boxes.appendChild(button);
        // owner 2026-12-12: "second button, an up arrow, copies to real prompt and closes" - only there in edit mode
        let copy = document.createElement('button');
        copy.id = 'toolbox_copy_button';
        copy.className = 'basic-button toolbox-edit-button toolbox-copy-button';
        copy.title = 'Put the edit text into the prompt box (replacing the prompt) and end edit mode';
        copy.innerHTML = '&#x2191;';
        copy.style.display = 'none';
        copy.addEventListener('click', e => {
            e.preventDefault();
            this.copyToPrompt();
        });
        boxes.appendChild(copy);
        neg.classList.add('toolbox-has-edit-button');
    }

    /** The edit text replaces the prompt, then edit mode ends (the negative prompt comes back). */
    copyToPrompt() {
        if (!this.editing) {
            return;
        }
        let prompt = getRequiredElementById('alt_prompt_textbox');
        prompt.value = getRequiredElementById('alt_negativeprompt_textbox').value;
        // lets Swarm take the new prompt (its parameter, its remembered value, the box size)
        prompt.dispatchEvent(new Event('input'));
        this.endEdit();
    }

    /** Starts edit mode: the negative prompt is kept aside (and in this browser's storage), the box starts empty or with the prompt. */
    startEdit() {
        let neg = getRequiredElementById('alt_negativeprompt_textbox');
        this.savedNeg = neg.value;
        ToolboxUI.remember(ToolboxUI.SAVED_NEG_KEY, this.savedNeg);
        this.editing = true;
        neg.value = this.settings.prompt_edit_copy ? getRequiredElementById('alt_prompt_textbox').value : '';
        neg.classList.add('toolbox-editing');
        getRequiredElementById('toolbox_edit_button').classList.add('toolbox-edit-button-on');
        getRequiredElementById('toolbox_copy_button').style.display = '';
        neg.focus();
    }

    /** Ends edit mode: the negative prompt goes back into its box exactly as it was, the edit text is dropped. */
    endEdit() {
        let neg = getRequiredElementById('alt_negativeprompt_textbox');
        this.editing = false;
        neg.value = this.savedNeg;
        neg.classList.remove('toolbox-editing');
        let button = document.getElementById('toolbox_edit_button');
        if (button) {
            button.classList.remove('toolbox-edit-button-on');
        }
        let copy = document.getElementById('toolbox_copy_button');
        if (copy) {
            copy.style.display = 'none';
        }
        // lets Swarm store the negative prompt again (its parameter and its remembered value)
        neg.dispatchEvent(new Event('input'));
        ToolboxUI.remember(ToolboxUI.SAVED_NEG_KEY, null);
    }

    /** A page reload during edit mode: the kept negative prompt goes back into the box. */
    restoreAfterReload() {
        let saved = ToolboxUI.recall(ToolboxUI.SAVED_NEG_KEY);
        if (saved === null || saved === undefined) {
            return;
        }
        let neg = getRequiredElementById('alt_negativeprompt_textbox');
        neg.value = saved;
        neg.dispatchEvent(new Event('input'));
        ToolboxUI.remember(ToolboxUI.SAVED_NEG_KEY, null);
    }

    /** In edit mode: Ctrl+Enter ends it, plain Enter does nothing (Swarm would start an image). Enter still picks a completion from Swarm's list. */
    onEditKey(e) {
        if (!this.editing || e.key != 'Enter' || e.target != document.getElementById('alt_negativeprompt_textbox')) {
            return;
        }
        if (e.ctrlKey) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.endEdit();
            return;
        }
        if (e.shiftKey || e.altKey || e.metaKey) {
            return;
        }
        if (typeof promptTabComplete != 'undefined' && promptTabComplete.popover) {
            return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
    }

    /** Every generation made during edit mode uses the kept negative prompt, not the edit text. Swarm has no hook for this, so its getGenInput is wrapped. */
    hookGenInput() {
        let original = getGenInput;
        let ui = this;
        getGenInput = function(input_overrides = {}, input_preoverrides = {}) {
            let input = original(input_overrides, input_preoverrides);
            if (ui.editing && !('negativeprompt' in input_overrides)) {
                if (ui.savedNeg) {
                    input['negativeprompt'] = ui.savedNeg;
                }
                else {
                    delete input['negativeprompt'];
                }
            }
            return input;
        };
    }

    // ---------- A picture stays chosen after a delete ----------

    /** Swarm's Delete moves one picture in the set direction; at the first/last picture (image shifting cycles off) that fails and nothing
     * stays chosen. While a Delete runs, a failed move is tried in the other direction. Swarm has no hook for this, so buttonsForImage
     * (to know when a Delete runs) and shiftToNextImagePreview are wrapped. */
    hookDeleteFallback() {
        let ui = this;
        let inDelete = false;
        let originalShift = shiftToNextImagePreview;
        shiftToNextImagePreview = function(next = true, expand = false, isArrows = false) {
            let moved = originalShift(next, expand, isArrows);
            if (!moved && inDelete && ui.settings && ui.settings.delete_fallback) {
                moved = originalShift(!next, expand, isArrows);
            }
            return moved;
        };
        let originalButtons = buttonsForImage;
        buttonsForImage = function(...args) {
            let list = originalButtons(...args);
            for (let def of list) {
                if (def.label == 'Delete' && typeof def.onclick == 'function') {
                    let onclick = def.onclick;
                    let deletedSrc = args[1];
                    def.onclick = function(...clickArgs) {
                        inDelete = true;
                        try {
                            return onclick.apply(this, clickArgs);
                        }
                        finally {
                            inDelete = false;
                            // a deleted picture can't come back after a Stop
                            if (ui.lastReal && ui.lastReal.src == deletedSrc) {
                                ui.lastReal = null;
                            }
                        }
                    };
                }
            }
            return list;
        };
    }

    // ---------- After Stop, the last chosen picture comes back ----------

    /** A picture that is a real file (not a live preview of an image being made, not a placeholder). */
    static isRealPicture(src) {
        return !!src && !src.startsWith('data:') && !src.startsWith('DOPLACEHOLDER');
    }

    /** Swarm's Stop leaves the half-done preview in the centre, and nothing chosen in the column when it removes the stopped image there.
     * The toolbox remembers the last real picture shown (setCurrentImage wrapped) and, after a Stop that ended the image shown in the
     * centre, shows and chooses that picture again (mainGenHandler.doInterrupt wrapped: Swarm's Stop, the e key and the restart button
     * all go through it). Previews Swarm still sends for the stopped image after that are kept out of the centre, with no time limit
     * (mainGenHandler.setCurrentImage wrapped). Swarm has no hook for any of it. */
    hookStopRestore() {
        let ui = this;
        /** The last real picture shown: {src, metadata, batchId}. */
        this.lastReal = null;
        /** Batch id of a stopped image, while waiting for the next image's first preview (no picture to go back to). */
        this.waitingAfter = null;
        /** Batch ids of stopped images: their previews stay out of the centre. */
        this.stoppedBatches = new Set();
        let originalSet = setCurrentImage;
        setCurrentImage = function(src, metadata = '', batchId = '', ...rest) {
            if (ToolboxUI.isRealPicture(src)) {
                ui.lastReal = { src: src, metadata: metadata, batchId: batchId };
                // a real picture in the centre (picked by you, or a finished one) ends the wait for the next image
                ui.waitingAfter = null;
            }
            return originalSet(src, metadata, batchId, ...rest);
        };
        let originalInterrupt = mainGenHandler.doInterrupt;
        mainGenHandler.doInterrupt = function(...args) {
            let current = document.getElementById('current_image_img');
            let stoppedBatch = (current && !ToolboxUI.isRealPicture(currentImgSrc)) ? current.dataset.batch_id : null;
            let result = originalInterrupt.apply(this, args);
            if (stoppedBatch && ui.settings && ui.settings.stop_restore) {
                // owner 2026-12-13: no time limit - previews Swarm still sends for a stopped image never take the centre again
                ui.stoppedBatches.add(stoppedBatch);
                if (ui.lastReal) {
                    ui.restoreLastReal();
                }
                else {
                    // owner 2026-12-12: no picture to go back to - "wait and switch to next preview when that comes"
                    ui.waitingAfter = stoppedBatch;
                }
            }
            return result;
        };
        // Swarm shows the previews of an image being made in the centre through mainGenHandler.setCurrentImage; a click on a column
        // block and the arrow keys call setCurrentImage directly, so a stopped picture can still be looked at by choosing it
        let originalHandlerSet = mainGenHandler.setCurrentImage;
        mainGenHandler.setCurrentImage = function(src, metadata = '', batchId = '', ...rest) {
            if (batchId && ui.stoppedBatches.has(batchId) && !ToolboxUI.isRealPicture(src)) {
                return;
            }
            return originalHandlerSet.apply(this, [src, metadata, batchId, ...rest]);
        };
        // Swarm puts every preview of an image being made into its column block through setImageFor
        let originalSetImageFor = mainGenHandler.setImageFor;
        mainGenHandler.setImageFor = function(imgHolder, src) {
            let result = originalSetImageFor.apply(this, [imgHolder, src]);
            let batchId = imgHolder && imgHolder.div ? imgHolder.div.dataset.batch_id : null;
            if (ui.waitingAfter && src && !src.startsWith('DOPLACEHOLDER') && batchId && batchId != ui.waitingAfter) {
                ui.waitingAfter = null;
                // with the centre on this image's batch, Swarm keeps updating it and puts the finished picture there
                setCurrentImage(src, imgHolder.metadata, batchId, true);
            }
            return result;
        };
    }

    /** Chooses the last real picture again: by its block in the column when it is there (so the column shows it chosen), else shown directly. */
    restoreLastReal() {
        let last = this.lastReal;
        if (!last) {
            return;
        }
        let batch = document.getElementById('current_image_batch');
        let block = batch ? [...batch.querySelectorAll('.image-block')].find(div => div.dataset.src == last.src) : null;
        let img = block ? block.querySelector('.image-block-img-inner') : null;
        if (img) {
            img.click();
        }
        else {
            setCurrentImage(last.src, last.metadata, last.batchId);
        }
    }

    // ---------- Variable names in Swarm's suggestions ----------

    /** Swarm suggests for <var: only the <setvar[...]> names in the prompt: the toolbox's switched-on variables are added to that list.
     * Swarm has no hook for this, so its 'var' suggestion function is wrapped. */
    hookVarSuggestions() {
        if (typeof promptTabComplete == 'undefined' || !promptTabComplete.prefixes['var']) {
            return;
        }
        let original = promptTabComplete.prefixes['var'].completer;
        let ui = this;
        let wrapped = function(prefix, prompt) {
            let result = original(prefix, prompt);
            let prefixLow = (prefix || '').toLowerCase();
            let ours = ui.varNames().filter(n => n.toLowerCase().includes(prefixLow));
            if (ours.length == 0) {
                return result;
            }
            // Swarm's 'no setvar found' answer is help text (lines starting with a line break), not names
            let names = result.filter(r => !`${r}`.startsWith('\n'));
            return [...names, ...ours.filter(n => !names.includes(n))];
        };
        for (let entry of Object.values(promptTabComplete.prefixes)) {
            if (entry.completer === original) {
                entry.completer = wrapped;
            }
        }
    }

    /** Names of the toolbox variables that are switched on: the pairs, then c1 and c2. */
    varNames() {
        if (!this.settings) {
            return [];
        }
        let names = [];
        if (this.settings.pairs_on) {
            for (let pair of this.settings.pairs.filter(p => p.on !== false)) {
                names.push(pair.name_a, pair.name_b, pair.name_c);
            }
        }
        if (this.settings.colours_on) {
            names.push('c1', 'c2');
        }
        return names.filter(n => n);
    }

    // ---------- Lock for the previews bar ----------

    /** Marks the bar as locked (the cursor no longer offers dragging). */
    applyBarLock() {
        let bar = document.getElementById('t2i-top-2nd-split-bar');
        if (bar) {
            bar.classList.toggle('toolbox-bar-locked', !!this.settings.lock_previews_bar);
        }
    }

    /** While locked, a press on the bar never reaches Swarm, so it can't be dragged. */
    onBarPress(e) {
        if (!this.settings || !this.settings.lock_previews_bar) {
            return;
        }
        let bar = document.getElementById('t2i-top-2nd-split-bar');
        if (bar && (e.target == bar || bar.contains(e.target))) {
            e.stopPropagation();
            if (e.type == 'mousedown') {
                e.preventDefault();
            }
        }
    }

    // ---------- Start ----------

    /** Hooks everything up; the features follow once the setup is loaded. */
    start() {
        this.build();
        this.hookGenInput();
        this.hookVarSuggestions();
        this.hookDeleteFallback();
        this.hookStopRestore();
        document.addEventListener('keydown', e => this.onEditKey(e), true);
        document.addEventListener('keydown', e => this.onKey(e), true);
        document.addEventListener('mousedown', e => this.onBarPress(e), true);
        document.addEventListener('touchstart', e => this.onBarPress(e), true);
        sessionReadyCallbacks.push(() => {
            this.restoreAfterReload();
            this.load();
        });
    }
}

let toolboxUI = new ToolboxUI();
toolboxUI.start();
