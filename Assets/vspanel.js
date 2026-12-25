/**
 * MoviePanel: a full-page panel over Swarm that edits VideoStages (owner 2026-12-22: "a replacement for the terrible UI VS has").
 * Layout = mockup A (owner: "definitely three columns"): clips + project pictures | the clip's H3 prompt fields + join | the clip's settings.
 * Opens with F8 or the 'MoviePanel' button beside VideoStages' tab, Esc closes. Columns resize by their edges; fold state, column widths and
 * every text box's height (per clip) are remembered in this browser.
 *
 * Data: VideoStages keeps everything in Swarm's hidden field #input_videostages (JSON) and the clip prompts in the main prompt as
 * <videoclip[n]> sections. The panel reads and writes those two fields, so VideoStages' own tab and Generate see every change.
 * A new clip is made by VideoStages' own '+ Add clip' (its defaults); everything else is written into the JSON.
 * The H3 prompt fields of each clip (template + values) live in the panel's project, keyed by VideoStages' clip id.
 */
class VSPanelUI {

    constructor() {
        this.RAW = '(imported text)';
        this.TEMPLATES = ['first_clip', 'next_clip'];
        // next_clip with the lines a "continue" clip needs; used by itself for a next_clip after a "continue" join
        this.CONTINUED = 'continue_clip';
        this.CARRIED = ['subjects'];
        // VideoStages' aspect ratios (dimensionPresets.ts): id, label, size at side length 512
        this.ASPECTS = [['1:1', '1:1 (Square)', 512, 512], ['4:3', '4:3 (Old PC)', 576, 448], ['3:2', '3:2 (Semi-wide)', 608, 416], ['8:5', '8:5', 608, 384],
            ['16:9', '16:9 (Standard Widescreen)', 672, 384], ['21:9', '21:9 (Ultra-Widescreen)', 768, 320], ['3:4', '3:4', 448, 576], ['2:3', '2:3 (Semi-tall)', 416, 608],
            ['5:8', '5:8', 384, 608], ['9:16', '9:16 (Tall)', 384, 672], ['9:21', '9:21 (Ultra-Tall)', 320, 768]].map(([id, label, w, h]) => ({ id, label, w, h }));
        this.outMode = null; // the Aspect Ratio picked in this session, as VideoStages keeps it (else worked out from the size)
        this.DEFAULT_MODEL = 'MiniMax/minimax_h3_fl2va_pruned_int8_convrot.safetensors'; // the maker's own FL2VA file: a first clip starts with its picture, and that is FL2VA's task (owner 2026-12-25: "the one i SHOULD use")
        this.MARKER = /\{(@?)([A-Za-z_][A-Za-z0-9_]*)(?:=([^}]*))?\}/g;
        this.EMPTY = '\x00';
        this.FREED = '; the framing is not kept.'; // the end of next_clip's Kept line, see framingLine
        this.HELD = 'vst-browser-media:';
        this.goodMedia = new Set(); // handle + file name of pictures VideoStages has in this page
        this.fillTries = {};
        this.learning = null;
        this.filling = null;
        this.UNSAVED = 'Unsaved project'; // as VSPanel.Unsaved: the name a never-saved project's kept states go by
        // what "Same for all clips" keeps alike; own = has an on/off switch of its own (key + 'Enabled')
        this.SHARED = [
            { key: 'model', text: v => this.baseName(v).replace(/\.safetensors$/i, '') || 'no model' },
            { key: 'steps', text: v => `${v} steps` },
            { key: 'cfgScale', text: v => `CFG ${v}` },
            { key: 'sampler', text: v => v || 'no sampler' },
            { key: 'scheduler', text: v => v || 'no scheduler' },
            { key: 'modelAttentionBackend', own: true, text: v => v || 'attention backend off' },
            { key: 'useSparseAttention', own: true, text: v => v ? `sparse attention ${v}` : 'sparse attention off' }
        ];
        this.templates = {};
        this.choices = {};
        this.loras = null;
        this.loraPreviews = {};
        this.images = {};
        this.thumbs = {};
        this.sel = 0;
        this.own = 0;
        this.renderPending = false;
        this.proj = this.loadJson('vsp_project', null) || this.freshProject();
        this.proj.media = this.proj.media || {}; // file name -> full path of the project's video and sound files
        this.medias = {};
        this.folds = this.loadJson('vsp_folds', {});
        this.boxh = this.loadJson('vsp_boxh', {});
        this.cols = this.loadJson('vsp_cols', {});
        this.root = null;
        this.versions = {}; // clip folder -> its kept versions, of the film versionsFilm (vsclips.js)
        this.versionsFilm = null;
        this.quiet = 0;
    }

    // ---------- small helpers ----------

    loadJson(key, fallback) {
        try {
            let raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        }
        catch (e) {
            showError(`MoviePanel: the saved panel data '${key}' in this browser could not be read (${e.message}) - starting without it.`);
            return fallback;
        }
    }

    saveJson(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        }
        catch (e) {
            showError(`MoviePanel: could not keep '${key}' in this browser: ${e.message}`);
        }
    }

    esc(text) {
        return `${text ?? ''}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    request(url, data) {
        return new Promise((resolve, reject) => {
            genericRequest(url, data, d => {
                if (d && d.error) {
                    reject(new Error(d.error));
                }
                else {
                    resolve(d);
                }
            }, 0, e => reject(new Error(`${e}`)));
        });
    }

    fail(text) {
        // Swarm's error box holds one message: one that follows another at once is shown with it, not in its place
        // (the reason a waiting clip could not start was overwritten by the line saying what else did not start)
        let now = Date.now();
        if (this.lastFail && now - this.lastFail.at < 2000 && !this.lastFail.text.includes(text)) {
            text = `${this.lastFail.text}\n${text}`;
        }
        this.lastFail = { text, at: now };
        showError(text);
    }

    freshProject() {
        return { name: '', note: '', pictures: [], project_fields: {}, speakers: [], fields: {}, media: {}, starts: {}, seeds: {}, enabled: {}, approved: {}, dirty: false };
    }

    saveProj() {
        this.saveJson('vsp_project', this.proj);
    }

    markDirty() {
        this.proj.dirty = true;
        this.saveProj();
        let flag = this.root?.querySelector('.vsp-projname');
        if (flag) {
            flag.innerHTML = this.projLabel();
        }
    }

    // ---------- VideoStages' two fields ----------

    /** VideoStages is on this page. Without it the panel keeps the clips itself (owner 2026-12-24: "i want to disable and uninstall VS for good",
     * "make sure we're standalone"). */
    hasVs() {
        return !!document.getElementById('input_videostages');
    }

    dataInput() {
        return document.getElementById('input_videostages') || this.ownField();
    }

    /** The panel's own field for the clips on a page without VideoStages. It is not one of Swarm's settings: only the panel reads it. It starts
     * with the panel's own copy of the project, which the browser keeps at every change (vsp_copy). */
    ownField() {
        if (this.ownEl) {
            return this.ownEl;
        }
        if (!this.promptInput()) {
            return null; // Swarm has not built its fields yet
        }
        let el = document.createElement('textarea');
        el.id = 'vsp_own_data';
        el.style.display = 'none';
        try {
            let copy = this.loadJson('vsp_copy', null);
            if (copy?.videostages) {
                this.ownFiles(copy.videostages);
                el.value = JSON.stringify(copy.videostages);
            }
        }
        catch (e) {
            this.fail(`MoviePanel: its copy of the last project could not be read (${e.message}). Open the project from its file.`);
        }
        document.body.append(el);
        this.ownEl = el;
        return el;
    }

    /** Without VideoStages a clip only names its files: a project picture by its file name, a video or sound file by its path in the project. */
    ownFiles(vs) {
        for (let clip of vs.clips || []) {
            (clip.references || []).forEach(r => delete r.vspPicture);
            (clip.keyframes || []).forEach(k => delete k.vspPicture);
            for (let key of ['initVideo', 'uploadedAudio']) {
                delete clip[key]?.vspPath;
            }
        }
    }

    /** A picture for a clip. VideoStages wants the picture itself; without it the clip only names the project picture. Either way the file is read once,
     * so a picture that cannot be read is said now. */
    async dataFor(path) {
        let data = await this.image(path);
        return this.hasVs() ? data : '';
    }

    /** A video or sound file for a clip, as dataFor. */
    async mediaFor(path) {
        return this.hasVs() ? await this.media(path) : '';
    }

    promptInput() {
        return document.getElementById('input_prompt');
    }

    readDoc() {
        let el = this.dataInput();
        if (!el || !el.value.trim()) {
            return { schemaVersion: 11, clips: [] };
        }
        let doc = JSON.parse(el.value);
        doc.clips = doc.clips || [];
        return doc;
    }

    /** VideoStages keeps two labels beside a model's name (architectureHint, modelProfileId). It makes a first clip for LTX, and
     * changing only the name left "ltx2" / "ltx-2.3" there: a parser warning in every video. Values: MiniMaxArchitectureModule.cs. */
    minimaxLabels(doc) {
        for (let clip of doc.clips || []) {
            let stages = clip.stages || [];
            for (let stage of stages) {
                if (/^MiniMax\//i.test(stage.model || '')) {
                    stage.modelProfileId = 'minimax-h3';
                }
            }
            if (/^MiniMax\//i.test(stages[0]?.model || '')) {
                clip.architectureHint = 'minimax';
                clip.modelProfileId = 'minimax-h3';
            }
        }
    }

    writeDoc(doc) {
        this.minimaxLabels(doc);
        let el = this.dataInput();
        this.own++;
        try {
            el.value = JSON.stringify(doc);
            triggerChangeFor(el);
        }
        finally {
            this.own--;
        }
        let names = new Set(doc.clips.flatMap(c => [...(c.references || []).map(r => r.uploadedMedia), ...(c.keyframes || []).map(k => k.uploadedImage)])
            .filter(m => `${m?.data ?? ''}`.startsWith('data:')).map(m => m.fileName));
        if (names.size) {
            this.learning = this.learnHandles(el, names);
        }
    }

    /** Reads the doc, lets fn change it, writes it back. Any failure reaches the owner. */
    editDoc(fn) {
        let doc;
        try {
            doc = this.readDoc();
        }
        catch (e) {
            this.fail(`MoviePanel: VideoStages' data could not be read (${e.message}) - nothing changed.`);
            return;
        }
        fn(doc);
        this.writeDoc(doc);
        this.markDirty();
    }

    // ---------- the panel's own copy of clips and prompts ----------
    // Swarm keeps its fields in browser cookies. A cookie holds about 4 KB; a bigger value is dropped without a word and the OLD one stays.
    // Whenever Swarm builds its fields anew (Comfy tab, parameter edits), that old project came back, into VideoStages' own copy too
    // (owner 2026-12-23: "the panel has again loaded the same 2 stage version of what i just ran in its three stage variant").

    /** What tells one version of a project from another. Pictures are not in it: VideoStages itself drops them on a page reload. */
    versionOf(vs, prompt) {
        let segs = this.splitPrompt(prompt || '').segs.map(s => [s.kind, s.idx, s.win, s.body.trim()]);
        return JSON.stringify([segs, (vs.clips || []).map(c => [c.id, `${c.duration}`, !!c.skipped, c.boundaryOut || 'cut',
            (c.stages || []).map(s => [`${s.model}`, `${s.steps}`, `${s.cfgScale}`, `${s.sampler}`, `${s.scheduler}`, (s.loras || []).map(l => `${l.name}`)])])]);
    }

    /** Puts every single setting of 'good' (size, clip and stage settings, LoRA and keyframe strengths) into 'doc', the same version of the
     * project by versionOf. Returns the names of those that were different. Owner 2026-12-24: "it threw out the set sol on reload". */
    putSettings(doc, good) {
        let changed = [];
        let single = v => v === null || typeof v != 'object';
        let same = (a, b) => (a || b ? `${a}` == `${b}` : true); // not there, false, 0 and '' are the same
        let copy = (to, from, skip = []) => {
            for (let key of new Set([...Object.keys(to), ...Object.keys(from)])) {
                if (skip.includes(key) || !single(to[key]) || !single(from[key]) || same(to[key], from[key])) {
                    continue;
                }
                changed.push(key);
                if (from[key] === undefined) {
                    delete to[key];
                }
                else {
                    to[key] = from[key];
                }
            }
        };
        copy(doc, good, ['schemaVersion']);
        doc.clips.forEach((clip, i) => {
            let from = good.clips[i];
            copy(clip, from, ['id']);
            (clip.stages || []).forEach((stage, si) => {
                let old = from.stages[si];
                copy(stage, old, ['id']);
                (stage.loras || []).forEach((lora, li) => copy(lora, old.loras[li]));
                let strengths = old.keyframeStrengths || [];
                if (strengths.length && JSON.stringify(stage.keyframeStrengths || []) != JSON.stringify(strengths)) {
                    changed.push('keyframeStrengths');
                    stage.keyframeStrengths = strengths;
                }
            });
        });
        return changed;
    }

    /** VideoStages' own copy, which it puts back after a page reload, has no uploaded files in it: the reference is still there, but empty, even
     * without the file's name (its serializeStateForDurableStorage). Takes the paths of such files from 'good', the same version of the project;
     * fillFiles then reads them. Returns how many. Owner 2026-12-24, reference empty after a refresh: "yeah, fail". */
    putFilePaths(doc, good) {
        let count = 0;
        doc.clips.forEach((clip, i) => {
            let from = good.clips[i];
            for (let [list, media] of [['references', 'uploadedMedia'], ['keyframes', 'uploadedImage']]) {
                let now = clip[list] || [], old = from[list] || [];
                now.forEach((x, xi) => {
                    let o = old.find(y => x.id && y.id == x.id) || (now.length == old.length ? old[xi] : null);
                    if (!x[media] && x.source == 'Upload' && o?.vspPicture) {
                        x[media] = { ...o[media] };
                        x.vspPicture = o.vspPicture;
                        count++;
                    }
                });
            }
            for (let key of ['initVideo', 'uploadedAudio']) {
                if (!clip[key] && from[key]?.vspPath) {
                    clip[key] = { ...from[key] };
                    count++;
                }
            }
        });
        return count;
    }

    /** The prompt on the page with the clip texts of 'prompt'; the text before the first clip stays as it is. */
    putClipTexts(prompt) {
        let parts = this.splitPrompt(this.promptInput().value);
        parts.segs = this.splitPrompt(prompt || '').segs;
        this.writePrompt(this.joinPrompt(parts));
    }

    tellRestored(before, after) {
        let n = count => `${count} clip${count == 1 ? '' : 's'}`;
        this.fail(`MoviePanel: Swarm had put an older version of the project back (${n(before)}). Your last version (${n(after)}) is in place again.`);
        if (this.isOpen()) {
            this.render(true);
        }
    }

    /** Swarm has just built its fields anew. The old fields are off the page, but still hold the last values. */
    fieldsRebuilt() {
        if (!this.keepReady) {
            return; // the page is still loading: keepTick looks at it
        }
        try {
            if (this.keptEl && this.keptPromptEl) {
                this.kept = { data: this.keptEl.value, prompt: this.keptPromptEl.value };
            }
            let el = this.dataInput(), promptEl = this.promptInput();
            this.keptEl = el;
            this.keptPromptEl = promptEl;
            if (!el || !promptEl || !this.kept) {
                return;
            }
            let was = this.readDoc(), wasPrompt = promptEl.value;
            let good = this.kept.data.trim() ? JSON.parse(this.kept.data) : { schemaVersion: 11, clips: [] };
            if (el.value != this.kept.data) {
                this.writeDoc(good);
            }
            this.putClipTexts(this.kept.prompt);
            if (this.versionOf(was, wasPrompt) != this.versionOf(good, this.kept.prompt)) {
                this.tellRestored((was.clips || []).length, (good.clips || []).length);
            }
        }
        catch (e) {
            this.fail(`MoviePanel: Swarm built its fields anew and the project could not be checked (${e.message}). Look at the clips before you save.`);
        }
    }

    /** Once a second: notes a changed project. After a page load first compares what came back with the copy. */
    async keepTick() {
        let el = this.dataInput(), promptEl = this.promptInput();
        if (!el || !promptEl || this.keepBusy) {
            return;
        }
        this.keepBusy = true;
        try {
            if (!this.keepReady) {
                // VideoStages puts its own copy back during its first 2 seconds and would write over ours
                this.keepFrom ??= Date.now() + (this.hasVs() ? 3000 : 0);
                if (Date.now() < this.keepFrom) {
                    return;
                }
                await this.checkLoaded();
                this.keptEl = this.dataInput();
                this.keptPromptEl = this.promptInput();
                this.kept = { data: this.keptEl.value, prompt: this.keptPromptEl.value }; // Swarm may build its fields anew before the next look
                this.keepReady = true;
                return;
            }
            if (el !== this.keptEl || (el.value == this.kept?.data && promptEl.value == this.kept?.prompt)) {
                return;
            }
            if (el.value.includes('"data:')) {
                return; // a picture just put in: VideoStages swaps it for a short handle in a moment
            }
            this.kept = { data: el.value, prompt: promptEl.value };
            let problems = this.saveProblems;
            this.saveJson('vsp_copy', this.projectFile());
            this.saveProblems = problems;
        }
        catch (e) {
            if (this.keepFailed != e.message) {
                this.keepFailed = e.message;
                this.fail(`MoviePanel: could not keep its copy of the project: ${e.message}`);
            }
            this.keepReady = true;
            this.keptEl ??= this.dataInput();
            this.keptPromptEl ??= this.promptInput();
        }
        finally {
            this.keepBusy = false;
        }
    }

    async checkLoaded() {
        let copy = this.loadJson('vsp_copy', null);
        if (!copy?.videostages) {
            return;
        }
        let was = this.readDoc(), wasPrompt = this.promptInput().value;
        if (this.versionOf(was, wasPrompt) == this.versionOf(copy.videostages, copy.prompt)) {
            let settings = this.putSettings(was, copy.videostages).length, files = this.putFilePaths(was, copy.videostages), problems = [];
            if (files) {
                await this.fillFiles(was, problems);
            }
            if (settings || files) {
                this.writeDoc(was);
                if (this.isOpen()) {
                    this.render();
                }
            }
            if (problems.length) {
                this.fail('MoviePanel, putting the files back after the reload:\n' + problems.join('\n'));
            }
            return;
        }
        let problems = [], after = copy.videostages.clips.length;
        await this.fillFiles(copy.videostages, problems);
        this.writeDoc(copy.videostages);
        this.putClipTexts(copy.prompt);
        this.tellRestored((was.clips || []).length, after);
        if (problems.length) {
            this.fail('MoviePanel, putting the last version back:\n' + problems.join('\n'));
        }
    }

    // ---------- the main prompt's <videoclip[n]> sections ----------

    /** The tags count the clips from 0 and the panel shows them from 1 (owner 2026-12-25: "is there any reason to keep the strange numbering
     * starting at zero?"). The tags stay as they are while VideoStages is installed: it writes the prompt anew from its own clips
     * (serializeClipPrompts) and drops a section whose number has no clip - counted from 1, that is the last clip's text. */
    splitPrompt(text) {
        let re = /<(videoclip|voice)\[(\d+)\](?::([^>]*))?>/g;
        let segs = [], m, last = 0, lead = null;
        while ((m = re.exec(text)) !== null) {
            if (lead === null) {
                lead = text.substring(0, m.index);
            }
            else {
                segs[segs.length - 1].body = text.substring(last, m.index);
            }
            segs.push({ kind: m[1], idx: parseInt(m[2]), win: m[3] ?? null, body: '' });
            last = m.index + m[0].length;
        }
        if (lead === null) {
            return { lead: text, segs: [] };
        }
        segs[segs.length - 1].body = text.substring(last);
        return { lead, segs };
    }

    joinPrompt(parts) {
        return parts.lead + parts.segs.map(s => `<${s.kind}[${s.idx}]${s.win === null ? '' : ':' + s.win}>` + s.body).join('');
    }

    clipBody(index) {
        let seg = this.splitPrompt(this.promptInput()?.value || '').segs.find(s => s.kind == 'videoclip' && s.idx == index && s.win === null);
        return seg ? seg.body.trim() : null;
    }

    writePrompt(text) {
        let el = this.promptInput();
        if (el.value == text) {
            return;
        }
        this.own++;
        try {
            el.value = text;
            triggerChangeFor(el);
        }
        finally {
            this.own--;
        }
    }

    setClipBody(index, body) {
        let parts = this.splitPrompt(this.promptInput().value);
        let seg = parts.segs.find(s => s.kind == 'videoclip' && s.idx == index && s.win === null);
        if (seg) {
            seg.body = `\n${body}\n`;
        }
        else {
            let fresh = { kind: 'videoclip', idx: index, win: null, body: `\n${body}\n` };
            let at = parts.segs.findIndex(s => s.kind == 'videoclip' && s.idx > index);
            if (at < 0) {
                at = parts.segs.findIndex(s => s.kind == 'voice');
            }
            if (at < 0) {
                at = parts.segs.length;
            }
            parts.segs.splice(at, 0, fresh);
        }
        this.writePrompt(this.joinPrompt(parts));
    }

    /** Takes out clip index's sections (whole clip and windows) and moves the later clips' numbers down by one. */
    removeClipSections(index) {
        let parts = this.splitPrompt(this.promptInput().value);
        parts.segs = parts.segs.filter(s => !(s.kind == 'videoclip' && s.idx == index));
        parts.segs.forEach(s => {
            if (s.kind == 'videoclip' && s.idx > index) {
                s.idx--;
            }
        });
        if (parts.segs.length == 0) {
            parts.lead = parts.lead.trimEnd();
        }
        this.writePrompt(this.joinPrompt(parts));
    }

    // ---------- H3 templates (same rules as the H3 Prompt Builder's h3core.py) ----------

    async loadTemplates() {
        if (Object.keys(this.templates).length) {
            return;
        }
        let get = async name => {
            let resp = await fetch(`ExtensionFile/Toolbox/Assets/h3/${name}.txt?r=${Date.now()}`);
            if (!resp.ok) {
                throw new Error(`template file ${name}.txt: HTTP ${resp.status}`);
            }
            return (await resp.text()).replace(/\r/g, '').replace(/\n+$/, '');
        };
        for (let name of [...this.TEMPLATES, this.CONTINUED]) {
            this.templates[name] = await get(name);
        }
        let lists = {}, cur = null;
        for (let line of (await get('choices')).split('\n')) {
            line = line.trim();
            if (!line || line.startsWith('#')) {
                continue;
            }
            let m = line.match(/^\[(\w+)\]$/);
            if (m) {
                cur = lists[m[1]] = lists[m[1]] || [];
            }
            else if (cur) {
                cur.push(line);
            }
        }
        this.choices = lists;
    }

    fieldsOf(text) {
        let out = [], seen = new Set();
        for (let m of text.matchAll(this.MARKER)) {
            let proj = m[1] == '@', name = m[2], key = (proj ? '@' : '') + name;
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            let kind = name == 'camera' && !proj ? 'camera' : (this.choices[name] ? 'choice' : 'text');
            out.push({ name, project: proj, kind, def: m[3] || '' });
        }
        return out;
    }

    /** 'of' = free text right after the movement: "holds a static shot" + "of the woman's face" (owner 2026-12-23: "so i could add stuff to the
     * camera setup, and that worked like a charm"). */
    cameraText(move, amplitude, speed, of) {
        if (!(move || '').trim()) {
            return '';
        }
        of = (of || '').replace(/\s*\n\s*/g, ' ').trim().replace(/\.+$/, ''); // the sentence gets its own dot; a line break typed in the box is a blank in the sentence
        return ['The camera', move.trim(), ...[of, amplitude, speed].map(p => (p || '').trim()).filter(p => p)].join(' ') + '.';
    }

    tidy(text) {
        let reg = new RegExp(` *${this.EMPTY}[ ${this.EMPTY}]*`, 'g');
        return text.split('\n').map(line => line.replace(reg, (match, offset) => {
            let before = line.substring(0, offset), after = line.substring(offset + match.length);
            if (!before || !after || before.endsWith('(') || '.,;:)'.includes(after[0])) {
                return '';
            }
            return ' ';
        })).join('\n');
    }

    valueOf(field, f) {
        if (field.project) {
            return this.proj.project_fields[field.name] ?? field.def;
        }
        let vals = f.values || {};
        if (field.kind == 'camera') {
            return this.cameraText(vals.camera, vals.amplitude, vals.speed, vals.camera_of);
        }
        if (field.name == 'action') {
            return this.speakText(vals.action ?? field.def, f.speakers); // spoken lines in H3's form (vsclips.js, speech)
        }
        return vals[field.name] ?? field.def;
    }

    /** freed = false: next_clip without "the framing is not kept" (a clip that continues; a text from before the template had it). */
    renderClip(f, continued = false, freed = true) {
        if (f.template == this.RAW) {
            return (f.raw || '').trim();
        }
        let text = this.templates[continued && f.template == 'next_clip' ? this.CONTINUED : f.template];
        if (text === undefined) {
            return `[template '${f.template}' not found]`;
        }
        let fields = {};
        this.fieldsOf(text).forEach(fl => fields[(fl.project ? '@' : '') + fl.name] = fl);
        return this.framingLine(this.tidy(text.replace(this.MARKER, (all, at, name) => (`${this.valueOf(fields[(at == '@' ? '@' : '') + name], f)}`.trim() || this.EMPTY))), freed);
    }

    /** "the framing is not kept" is what lets H3 leave the picture's framing; without it the Shot field is followed only now and then (owner's own
     * clips measured 2026-12-24: with it 42 of 44 left the picture's framing, without 12 of 29). The template writes it, except where Kept
     * itself says something about the framing or the camera position. */
    framingLine(text, freed) {
        return text.split('\n').map(line => {
            if (!line.endsWith(this.FREED)) {
                return line;
            }
            let own = line.slice(0, -this.FREED.length);
            if (!freed || /framing|camera position/i.test(own)) {
                return own;
            }
            return / -$/.test(own) ? own + this.FREED.slice(1) : own.replace(/[\s.;,]+$/, '') + this.FREED;
        }).join('\n');
    }

    /** Did the panel itself write this text from the fields? Also the form from before next_clip said "the framing is not kept". */
    isOwnText(body, f, continued) {
        return body == this.renderClip(f, continued).trim() || (!continued && body == this.renderClip(f, false, false).trim());
    }

    // ---------- the text read back into the fields (owner 2026-12-24: "with a highly structured block of text like the final swarm prompt, wtf is
    // the problem with reversing that into components?") ----------

    /** "pushes in of her face with small amplitude at slow speed" -> the four camera fields. */
    cameraParts(text) {
        let out = { camera: '', camera_of: '', amplitude: '', speed: '' }, rest = text.trim();
        for (let key of ['speed', 'amplitude']) {
            let hit = (this.choices[key] || []).find(c => rest.toLowerCase().endsWith(c.toLowerCase()));
            if (hit) {
                out[key] = hit;
                rest = rest.slice(0, -hit.length).trim();
            }
        }
        let move = [...(this.choices.camera || [])].sort((a, b) => b.length - a.length).find(c => rest.toLowerCase().startsWith(c.toLowerCase()));
        out.camera = move || rest;
        out.camera_of = move ? rest.slice(move.length).trim() : '';
        return out;
    }

    /** Fields that stand side by side in the template with only a blank between them: a dropdown takes its longest choice the text begins with, the
     * camera its "The camera ... ." sentence, the last field the rest. */
    partsOf(chunk, fields) {
        let vals = {}, rest = chunk.trim();
        fields.forEach((fl, n) => {
            if (fl.kind == 'camera') {
                let m = rest.match(/^The camera\s+([^.]*)\.\s*/);
                Object.assign(vals, this.cameraParts(m ? m[1] : ''));
                rest = m ? rest.slice(m[0].length) : rest;
            }
            else if (n == fields.length - 1) {
                vals[fl.name] = rest;
                rest = '';
            }
            else {
                let low = rest.toLowerCase();
                let hit = [...(this.choices[fl.name] || [])].sort((a, b) => b.length - a.length)
                    .find(c => low.startsWith(c.toLowerCase()) && (rest.length == c.length || /\s/.test(rest[c.length])));
                vals[fl.name] = hit ? rest.slice(0, hit.length) : '';
                rest = hit ? rest.slice(hit.length).trim() : rest;
            }
        });
        if (rest) { // the camera was last and text is left: nothing is dropped
            let last = fields[fields.length - 1];
            vals[last.kind == 'camera' ? 'camera_of' : last.name] = `${vals[last.kind == 'camera' ? 'camera_of' : last.name] || ''} ${rest}`.trim();
        }
        return vals;
    }

    /** Reads a clip's prompt text with a template: {field: value}, or null when the text does not have the template's lines. */
    readText(body, templateName) {
        let text = this.templates?.[templateName];
        if (text === undefined || !body) {
            return null;
        }
        let known = {};
        this.fieldsOf(text).forEach(fl => known[(fl.project ? '@' : '') + fl.name] = fl);
        let freed = '\x01', esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
        let pieces = text.trim().replace(this.FREED, freed).split(new RegExp(`(${this.MARKER.source}|${freed})`));
        // split() also gives the marker's own groups: [text, whole, at, name, default, text, ...]; for the framing sentence the three are undefined
        let re = '^\\s*', groups = [], open = null;
        for (let i = 0; i < pieces.length; i += 5) {
            let lit = pieces[i] || '', whole = pieces[i + 1];
            if (open && lit.trim() === '' && whole && whole != freed) {
                // only a blank between two fields: they are read as one piece
            }
            else {
                open = null;
                re += esc(lit);
            }
            if (whole === undefined) {
                break;
            }
            if (whole == freed) {
                open = null;
                re += '(?:[;\\s]*the framing is not kept\\.)?';
                continue;
            }
            let fl = known[(pieces[i + 2] == '@' ? '@' : '') + pieces[i + 3]];
            if (open) {
                open.push(fl);
            }
            else {
                open = [fl];
                groups.push(open);
                re += '([\\s\\S]*?)';
            }
        }
        let m = body.trim().match(new RegExp(re + '\\s*$'));
        if (!m) {
            return null;
        }
        let vals = {};
        groups.forEach((fields, g) => Object.assign(vals, this.partsOf(m[g + 1], fields.filter(fl => !fl.project))));
        return vals;
    }

    /** A clip's text that the fields did not write - typed in Swarm's prompt box or in the panel's own prompt box, or copied from another clip - is
     * read back into the fields. A text that does not have the template's lines stays as it is, and the fields with it. */
    syncFields(doc) {
        if (!this.templates || !this.choices) {
            return;
        }
        doc.clips.forEach((clip, i) => {
            let f = this.proj.fields[clip.id], body = this.clipBody(i);
            if (!f || f.template == this.RAW || !body) {
                return;
            }
            let continued = this.isContinued(i, doc);
            if (this.isOwnText(body, f, continued)) {
                return;
            }
            let forms = f.template == 'next_clip' ? (continued ? [this.CONTINUED, f.template] : [f.template, this.CONTINUED]) : [f.template];
            let vals = forms.map(t => this.readText(body, t)).find(v => v);
            if (!vals) {
                return;
            }
            // spoken lines go back into the field in their short form
            let short = t => this.unspeakText(t, this.speakersFor(f));
            if (vals.action !== undefined) {
                vals.action = short(vals.action);
            }
            let typedShort = this.speakerIds(body).length > 0; // a short line typed into the text itself: written out below
            if (Object.keys(vals).every(k => `${f.values[k] ?? ''}` == vals[k])) {
                if (!typedShort) {
                    return;
                }
            }
            else {
                Object.assign(f.values, vals);
                this.markDirty();
            }
            this.takeSpeakers(f);
            // the same words with other blanks: the fields' own text takes its place, so nothing is marked as typed by hand
            let own = this.renderClip(f, continued), flat = t => short(t).replace(/\s+/g, '');
            if (own != body && flat(own) == flat(body)) {
                this.setClipBody(i, own);
            }
        });
    }

    newFields(template, previous) {
        let f = { template, values: {} };
        if (template == this.RAW) {
            f.raw = '';
            return f;
        }
        let before = previous?.values || {};
        for (let fl of this.fieldsOf(this.templates[template])) {
            if (fl.project) {
                continue;
            }
            if (fl.kind == 'camera') {
                Object.assign(f.values, { camera: '', camera_of: '', amplitude: '', speed: '' });
            }
            else if (this.CARRIED.includes(fl.name) && before[fl.name]) {
                f.values[fl.name] = before[fl.name];
            }
            else {
                f.values[fl.name] = fl.def;
            }
        }
        return f;
    }

    /** Writes the clip's prompt section from its fields. */
    writeClip(index) {
        let doc = this.readDoc();
        let clip = doc.clips[index];
        let f = clip && this.proj.fields[clip.id];
        if (!f) {
            return;
        }
        this.setClipBody(index, this.renderClip(f, this.isContinued(index, doc)));
        this.markDirty();
    }

    /** Is clip index joined to the one before it with "continue"? */
    isContinued(index, doc) {
        return index > 0 && doc.clips[index - 1]?.boundaryOut == 'continue';
    }

    /** H3 has to be told what the clip before is for (<Video 1>, "video continuation"; from the author of VideoStages, 2026-12-23). The lines come and go
     * with the join, wherever it was changed. Only a text the panel itself wrote is touched, never one edited by hand. */
    syncJoinLines(doc) {
        let changed = false;
        doc.clips.forEach((clip, i) => {
            let f = this.proj.fields[clip.id];
            if (f?.template != 'next_clip' || !this.templates[this.CONTINUED]) {
                return;
            }
            let continued = this.isContinued(i, doc), body = this.clipBody(i), bare = this.renderClip(f, false, false).trim();
            if (body === this.renderClip(f, continued).trim()) {
                return;
            }
            // a kept version keeps the text it was made with, also one from before "the framing is not kept"
            if (body === this.renderClip(f, !continued).trim() || (body === bare && (continued || !this.isVersion(this.takesOf(clip.id).view)))) {
                this.setClipBody(i, this.renderClip(f, continued));
                changed = true;
            }
        });
        if (changed) {
            this.markDirty();
        }
    }

    /** Clip i's text for the Comfy workflow: there the frames are locked and no <Video 1> is handed over, so without those lines. */
    workflowText(i, doc) {
        let f = this.proj.fields[doc.clips[i].id], body = this.clipBody(i);
        return f?.template == 'next_clip' && body === this.renderClip(f, true).trim() ? this.renderClip(f, false, false).trim() : body;
    }

    // ---------- pictures ----------

    /** A path as this Swarm's PC sees it: DRIVE's L: (R9's F:), O:/N: (X3D's F:/C:) and the UNC forms are changed back. */
    localPath(path) {
        path = path.trim().replace(/^"|"$/g, '').replace(/\//g, '\\');
        let host = location.hostname.toLowerCase();
        let map = host.startsWith('r9') ? [[/^L:\\/i, 'F:\\'], [/^\\\\r9-5090\\f\\/i, 'F:\\']]
            : host.startsWith('x3d') ? [[/^O:\\/i, 'F:\\'], [/^N:\\/i, 'C:\\'], [/^\\\\x3d\\f\\/i, 'F:\\'], [/^\\\\x3d\\c\\/i, 'C:\\']] : [];
        for (let [re, to] of map) {
            if (re.test(path)) {
                return path.replace(re, to);
            }
        }
        return path;
    }

    async image(path) {
        if (!this.images[path]) {
            this.images[path] = this.request('VSPanelImage', { path }).then(d => d.image);
            this.images[path].catch(() => delete this.images[path]);
        }
        return this.images[path];
    }

    baseName(path) {
        return path.split(/[\\/]/).pop();
    }

    pcName(path) {
        let host = location.hostname.toLowerCase();
        if (host.startsWith('r9')) {
            return 'R9';
        }
        if (host.startsWith('x3d')) {
            return 'X3D';
        }
        let unc = path.match(/^\\\\([^\\]+)\\/);
        return unc ? unc[1].split('-')[0].toUpperCase() : '';
    }

    saveName() {
        let first = this.proj.pictures[0];
        let m = first && this.baseName(first).match(/\d{4}-\d\d-\d\d - \d\d-\d\d-\d\d/);
        if (!m) {
            return '';
        }
        let pc = this.pcName(first);
        return `${pc ? pc + ' - ' : ''}${m[0]}.h3.json`;
    }

    async referenceFor(path) {
        let data = await this.dataFor(path);
        return {
            id: `clip_reference_vsp_${Date.now()}_${Math.floor(Math.random() * 1e6)}`,
            kind: 'image', source: 'Upload', uploadedMedia: { data, fileName: this.baseName(path) },
            includeSoundtrack: false, mediaDurationSeconds: 0, drivesClipLength: false, mediaScale: 1, startSeconds: 0, lengthSeconds: 0
        };
    }

    /** Sets a clip's picture reference: replaces its first uploaded image reference, or adds one. */
    async setReference(clipIndex, path) {
        let ref;
        try {
            ref = await this.referenceFor(path);
        }
        catch (e) {
            this.fail(e.message);
            return;
        }
        this.editDoc(doc => {
            let clip = doc.clips[clipIndex];
            let refs = clip.references || [];
            let at = refs.findIndex(r => r.kind == 'image' && r.source == 'Upload');
            if (at >= 0) {
                refs[at] = ref;
            }
            else {
                refs.unshift(ref);
            }
            clip.references = refs;
        });
        this.render();
    }

    /** The pictures of the clip before that this clip does not have yet. */
    missingPictures(clips, index) {
        let same = (a, b) => a.source == b.source && a.uploadedMedia?.fileName == b.uploadedMedia?.fileName && a.uploadedMedia?.data == b.uploadedMedia?.data;
        let have = (clips[index]?.references || []).filter(r => r.kind == 'image');
        return (clips[index - 1]?.references || []).filter(r => r.kind == 'image' && !have.some(h => same(h, r)));
    }

    /** Adds the pictures of the clip before to the selected clip, as VideoStages' "Copy from Clip 0" adds the missing ones. */
    copyPictures() {
        this.editDoc(doc => {
            let clip = doc.clips[this.sel];
            let copies = this.missingPictures(doc.clips, this.sel).map((r, i) => Object.assign(JSON.parse(JSON.stringify(r)), { id: `clip_reference_vsp_${Date.now()}_${i}` }));
            clip.references = (clip.references || []).concat(copies);
        });
        this.render(true);
    }

    // ---------- clips ----------

    vsAddButton() {
        return [...document.querySelectorAll('#videostages-editor button')].find(b => b.textContent.trim() == '+ Add clip');
    }

    /** Without VideoStages: a new clip as VideoStages made it - the length, the settings and the LoRAs of the clip before, no picture. */
    addOwnClip() {
        let doc = this.readDoc(), prev = doc.clips[doc.clips.length - 1];
        let id = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`; // never the id of a deleted clip: its kept versions are filed under it
        let stage = prev?.stages?.[0] ? JSON.parse(JSON.stringify(prev.stages[0])) : {
            skipped: false, control: 0.5, controlNetStrength: 0.8, icLoraStrengths: [], keyframeStrengths: [], upscale: 1, upscaleMethod: 'pixel-lanczos',
            model: this.DEFAULT_MODEL, modelProfileId: 'minimax-h3', steps: 16, cfgScale: 1, sampler: 'euler', scheduler: 'beta', h3AttentionWindowSeconds: 0,
            modelAttentionBackend: 'comfy kitchen attention', modelAttentionBackendEnabled: false, useSparseAttention: 'sol', useSparseAttentionEnabled: false, loras: []
        };
        stage.id = `stage_${id}_0`;
        stage.keyframeStrengths = [];
        stage.icLoraStrengths = [];
        doc.clips.push({
            id: `clip_${id}`, architectureHint: 'minimax', modelProfileId: 'minimax-h3', skipped: false, boundaryOut: 'cut', boundaryOutCarryAudio: false,
            boundaryOutReferenceScale: 1, boundaryOutReferenceIncludeSoundtrack: true, boundaryOutOverlap: 39, duration: prev?.duration || 5, useSeedVr: false,
            audioOnly: false, refFraming: 'crop', h3TextEncoder: prev?.h3TextEncoder || 'default', h3ReferenceImageSize: 'match', audioSource: 'Native', icLoras: [],
            saveAudioTrack: false, clipLengthFromAudio: false, clipLengthFromControlNet: false, reuseAudio: false, uploadedAudio: null,
            uploadedAudioDurationSeconds: 0, uploadedAudioStartSeconds: 0, uploadedAudioLengthSeconds: 0, initVideo: null, retake: null, keyframes: [],
            references: [], stages: [stage]
        });
        this.writeDoc(doc);
        return doc.clips.length - 1;
    }

    /** Adds a clip through VideoStages' own '+ Add clip' (its defaults, settings from the clip before); resolves to the new clip's index. */
    addVsClip() {
        return new Promise((resolve, reject) => {
            if (!this.hasVs()) {
                resolve(this.addOwnClip());
                return;
            }
            let button = this.vsAddButton();
            if (!button) {
                reject(new Error('MoviePanel: VideoStages\' "+ Add clip" button was not found - is VideoStages loaded on this page?'));
                return;
            }
            let before = this.readDoc().clips.length;
            button.click();
            let tries = 0;
            let check = () => {
                let now = this.readDoc().clips.length;
                if (now > before) {
                    resolve(now - 1);
                }
                else if (++tries > 50) {
                    reject(new Error('MoviePanel: VideoStages did not add the clip within 5 seconds.'));
                }
                else {
                    setTimeout(check, 100);
                }
            };
            setTimeout(check, 100);
        });
    }

    /** A new clip gets a MiniMax model: VideoStages' own default is Swarm's Model / Video Model field, else the first model of its
     * list (LTX/...). Owner 2026-12-22: "why would it choose an ltx model in the first place? it's a minimax builder" - the model of
     * the clip before it when that is MiniMax, else DEFAULT_MODEL. */
    minimaxModel(index) {
        this.editDoc(doc => {
            let clip = doc.clips[index];
            let prev = doc.clips[index - 1]?.stages?.[0];
            let before = prev?.model || '';
            let model = /^MiniMax\//i.test(before) ? before : this.DEFAULT_MODEL;
            for (let stage of clip.stages || []) {
                if (!/^MiniMax\//i.test(stage.model || '')) {
                    stage.model = model; // as the panel's model dropdown: VideoStages works out the rest from the name
                    // the clip was made for the other model (LTX: 8) - VideoStages' overlap default for MiniMax H3
                    // (MiniMaxArchitectureModule.cs, Continue) is 39. Owner: "39 is the default, just not in yours"
                    clip.boundaryOutOverlap = 39;
                }
                // owner 2026-12-22: "Yes, Euler / Beta" - as the model: the clip before it, else Euler / Beta
                stage.sampler = prev?.sampler || 'euler';
                stage.scheduler = prev?.scheduler || 'beta';
                if (!prev) {
                    // the first clip of a project, added through VideoStages' own button, came with VideoStages' 8 steps
                    // (owner 2026-12-25: "the defaults are wrong / new gives me 8 steps") - 16 and CFG 1, as without VideoStages
                    stage.steps = 16;
                    stage.cfgScale = 1;
                }
            }
            if (prev && !this.proj.perClip) {
                (clip.stages || []).forEach((stage, si) => this.copyShared(doc.clips[index - 1].stages[si], stage));
            }
        });
    }

    /** As VideoStages' timelineEdit.ts clampClipRefsToDuration after a duration change (owner: "Yes, like VS"): keyframes past
     * the clip's last frame are pulled back to it. Last frame = VideoStages' framesForClip with Swarm's video FPS and the MiniMax
     * frame grid (17, origin 5); a clip with a non-MiniMax stage only gets its frames rounded, as VideoStages does when it
     * can't tell the grid. */
    clampKeyframes(clip) {
        let frames = clip.keyframes || [];
        let fpsInput = document.getElementById('input_videofps') || document.getElementById('input_videoframespersecond');
        let fps = Math.max(1, Math.round(parseFloat(fpsInput?.value) || 24));
        let allMiniMax = (clip.stages || []).length && clip.stages.every(s => /^MiniMax\//i.test(s.model || ''));
        let max = null;
        if (allMiniMax) {
            let grid = 17, origin = 5;
            let intervals = Math.max(0, Math.ceil(clip.duration * fps));
            max = Math.max(1, origin + Math.ceil(Math.max(0, intervals + 1 - origin) / grid) * grid);
        }
        for (let k of frames) {
            let f = Math.max(1, Math.round(k.frame || 1));
            k.frame = max === null ? f : Math.min(f, max);
        }
    }

    /** A clip that continues takes the prompt of the clip before as it stands in Swarm's prompt, text for text, also what was typed there by hand
     * (owner 2026-12-24: "why would continue not take the whole prompt shit with it", "copy the swarm prompt over instead of 17 fields' content").
     * The fields are those of the clip before too, so the form shows what the text says. */
    takePrompt(index) {
        let doc = this.readDoc(), clip = doc.clips[index], before = doc.clips[index - 1];
        let p = before && this.proj.fields[before.id], body = this.clipBody(index - 1);
        this.proj.fields[clip.id] = p ? JSON.parse(JSON.stringify(p)) : { template: this.RAW, raw: body || '' };
        this.writeClip(index);
        if (body !== null && body !== undefined) {
            this.setClipBody(index, body);
        }
    }

    /** The join before clip 'index' was set to continue: a clip that was only added and has nothing written yet takes the whole prompt of the clip
     * before. A clip with anything of its own in it stays as it is. */
    continuePrompt(index) {
        let doc = this.readDoc(), clip = doc.clips[index], before = doc.clips[index - 1];
        let f = clip && this.proj.fields[clip.id], p = before && this.proj.fields[before.id];
        if (!f || !p || f.template == this.RAW || p.template == this.RAW || !this.templates) {
            return;
        }
        if (JSON.stringify(f.values) != JSON.stringify(this.newFields(f.template, p).values)) {
            return;
        }
        this.takePrompt(index);
    }

    /** '+ Continue': a new clip that goes on from the last one, with everything of it - prompt, length, settings, LoRAs, picture - and the join set
     * to continue (as the Comfy timeline's "duplicate the last column and append it as the next segment"). */
    async addContinued() {
        try {
            await this.loadTemplates();
            let doc = this.readDoc(), last = doc.clips.length - 1, before = doc.clips[last];
            if (!before) {
                this.fail('MoviePanel: there is no clip to continue.');
                return;
            }
            let name = (before.references || []).find(r => r.kind == 'image')?.uploadedMedia?.fileName;
            let path = name && this.proj.pictures.find(p => this.baseName(p) == name);
            let index = await this.addVsClip();
            this.minimaxModel(index);
            this.editDoc(d => {
                d.clips[last].boundaryOut = 'continue';
                d.clips[index].stages.forEach((stage, si) => before.stages[si] && Object.assign(stage, JSON.parse(JSON.stringify(before.stages[si])), { id: stage.id }));
            });
            if (path) {
                await this.setReference(index, path);
            }
            this.takePrompt(index);
            this.sel = index;
            this.markDirty();
            this.render();
        }
        catch (e) {
            this.fail(e.message);
        }
    }

    async addClip(template) {
        try {
            await this.loadTemplates();
            let doc = this.readDoc();
            let previous = doc.clips.length ? this.proj.fields[doc.clips[doc.clips.length - 1].id] : null;
            let index = await this.addVsClip();
            this.minimaxModel(index);
            let clip = this.readDoc().clips[index];
            this.proj.fields[clip.id] = this.newFields(template, previous);
            this.writeClip(index);
            this.sel = index;
            if (template == 'first_clip') {
                this.nextTemplate = 'next_clip';
            }
            this.markDirty();
            this.render();
        }
        catch (e) {
            this.fail(e.message);
        }
    }

    deleteClip(index) {
        let doc = this.readDoc();
        let clip = doc.clips[index];
        let kept = clip ? this.versionsOf(clip.id) || [] : [];
        let folder = kept[0]?.folder.replace(/\\[^\\]+$/, '');
        if (!clip || !confirm(`Delete Clip ${index + 1}?${kept.length ? ` It leaves the project; its ${kept.length} kept version${kept.length == 1 ? '' : 's'} stay in ${folder}` : ''}`)) {
            return;
        }
        this.removeClipSections(index);
        this.editDoc(d => d.clips.splice(index, 1));
        delete this.proj.fields[clip.id];
        delete this.proj.takes?.[clip.id];
        delete this.proj.starts?.[clip.id];
        delete this.proj.seeds?.[clip.id];
        delete this.proj.enabled?.[clip.id];
        delete this.proj.approved?.[clip.id];
        this.sel = Math.min(this.sel, Math.max(0, doc.clips.length - 2));
        this.markDirty();
        this.render();
    }

    // ---------- LoRAs ----------

    loraKey(name) {
        return `${name}`.replace(/\.(safetensors|ckpt|pt|bin|gguf)$/i, '').toLowerCase();
    }

    /** The LoRA list from Swarm, read once for the panel (preview pictures of the LoRAs in the clips). */
    async loadLoras() {
        if (this.loras) {
            return this.loras;
        }
        let d = await this.request('ListModels', { path: '', depth: 20, subtype: 'LoRA', sortBy: 'Name', allowRemote: true, sortReverse: false, dataImages: true });
        this.loras = { folders: (d.folders || []).slice().sort((a, b) => a.localeCompare(b)), files: d.files || [] };
        this.keepLoraPreviews(this.loras.files);
        return this.loras;
    }

    /** A LoRA's picture: by folder and name, else by its file name alone when just one LoRA has it (a LoRA moved to
     *  another folder keeps its picture in the clips that still name the old place). */
    loraPreview(name) {
        let key = this.loraKey(name);
        if (this.loraPreviews[key]) {
            return this.loraPreviews[key];
        }
        let base = k => k.split('/').pop();
        let same = Object.keys(this.loraPreviews).filter(k => base(k) == base(key));
        return same.length == 1 ? this.loraPreviews[same[0]] : null;
    }

    keepLoraPreviews(files) {
        for (let f of files) {
            if (f.preview_image && !f.preview_image.includes('placeholder')) {
                this.loraPreviews[this.loraKey(f.name)] = f.preview_image;
            }
        }
    }

    /** Asks Swarm again for the MINIMAX LoRA folder alone (what the picker shows) and puts the answer into the kept list.
     *  The picker does this on every open, behind the list it already shows: a list read once never showed a LoRA that
     *  arrived later (owner 2026-12-25: "lora picker in panel does not pick up new ones"), and waiting for the whole LoRA
     *  list on every open was "noticably slower to pop". */
    async rereadMinimaxLoras() {
        let mm = name => /^minimax(\/|$)/i.test(name);
        // Swarm compares the folder name letter for letter, so it is asked by the spelling it gave before
        let root = (this.loras?.folders || []).find(f => /^minimax$/i.test(f));
        if (!root) {
            this.loras = null;
            return await this.loadLoras();
        }
        let d = await this.request('ListModels', { path: root, depth: 20, subtype: 'LoRA', sortBy: 'Name', allowRemote: true, sortReverse: false, dataImages: true });
        let folders = [root].concat((d.folders || []).map(f => `${root}/${f}`)), files = d.files || [];
        this.loras = {
            folders: this.loras.folders.filter(f => !mm(f)).concat(folders).sort((a, b) => a.localeCompare(b)),
            files: this.loras.files.filter(f => !mm(f.name)).concat(files)
        };
        // pictures of MINIMAX LoRAs that are no longer at that place go, so a moved one is not counted twice
        let have = new Set(files.map(f => this.loraKey(f.name)));
        for (let k of Object.keys(this.loraPreviews)) {
            if (mm(k) && !have.has(k)) {
                delete this.loraPreviews[k];
            }
        }
        this.keepLoraPreviews(files);
        return this.loras;
    }

    async openLoraPicker(stageIndex) {
        let list, kept = !!this.loras;
        try {
            list = await this.loadLoras();
        }
        catch (e) {
            this.fail(`MoviePanel: the LoRA list could not be read: ${e.message}`);
            return;
        }
        // a MiniMax builder: only the MINIMAX LoRA folder and its subfolders (owner: "MAYBE just show the ones we need")
        let mm = name => /^minimax(\/|$)/i.test(name);
        let only = l => ({ folders: l.folders.filter(mm), files: l.files.filter(f => mm(f.name)) });
        let sig = l => l.folders.join('|') + '||' + l.files.map(f => f.name).join('|');
        list = only(list);
        // no "(all)": each folder shows only the LoRAs directly in it (owner: "it should NOT show subfolder's content on the
        // top level", "Remove (all)")
        let folder = localStorage.getItem('vsp_lorafolder') || '';
        if (!list.folders.includes(folder)) {
            folder = list.folders[0] || '';
        }
        let dirOf = name => name.includes('/') ? name.substring(0, name.lastIndexOf('/')) : '';
        let pop = this.popup(`<span style="font-weight:600">Add LoRA to stage S${stageIndex}</span><input type="text" class="vsp-lsearch" placeholder="search name or title" style="max-width:320px">`,
            `<div class="pmain"><div class="vsp-folders"></div><div class="pb"></div></div>`);
        let folders = pop.querySelector('.vsp-folders'), grid = pop.querySelector('.pb'), search = pop.querySelector('.vsp-lsearch');
        let fill = () => {
            folders.innerHTML = list.folders.map(f => `<span data-f="${this.esc(f)}" class="${f == folder ? 'on' : ''}">${this.esc(f)}</span>`).join('');
            let words = search.value.toLowerCase().split(/\s+/).filter(w => w);
            let shown = list.files.filter(f => dirOf(f.name).toLowerCase() == folder.toLowerCase() && words.every(w => `${f.name} ${f.title || ''}`.toLowerCase().includes(w)));
            grid.innerHTML = shown.slice(0, 400).map((f, i) => `<div class="vsp-lcard" data-i="${list.files.indexOf(f)}">`
                + (this.loraPreviews[this.loraKey(f.name)] ? `<img src="${this.loraPreviews[this.loraKey(f.name)]}" loading="lazy">` : `<img alt="">`)
                + `<div>${this.esc(f.title || this.baseName(f.name))}<small>${this.esc(this.loraKey(f.name))}</small></div></div>`).join('')
                + (shown.length > 400 ? `<div class="vsp-hint">${shown.length - 400} more - search to narrow</div>` : '');
        };
        folders.addEventListener('click', e => {
            let span = e.target.closest('span[data-f]');
            if (span) {
                folder = span.dataset.f;
                localStorage.setItem('vsp_lorafolder', folder);
                fill();
            }
        });
        search.addEventListener('input', fill);
        grid.addEventListener('click', e => {
            let card = e.target.closest('.vsp-lcard');
            if (!card) {
                return;
            }
            let file = list.files[parseInt(card.dataset.i)];
            let weight = typeof file.lora_default_weight == 'number' ? file.lora_default_weight : 1;
            this.editDoc(doc => {
                let stage = doc.clips[this.sel].stages[stageIndex];
                stage.loras = stage.loras || [];
                stage.loras.push({ name: file.name.replace(/\.(safetensors|ckpt|pt|bin|gguf)$/i, ''), weight });
            });
            pop.remove();
            this.render();
        });
        fill();
        search.focus();
        if (kept) {
            // the picker is up with the kept list; Swarm's present one follows and replaces it when it differs
            this.rereadMinimaxLoras().then(l => {
                let now = only(l);
                if (pop.isConnected && sig(now) != sig(list)) {
                    list = now;
                    if (!list.folders.includes(folder)) {
                        folder = list.folders[0] || '';
                    }
                    fill();
                }
            }, e => this.fail(`MoviePanel: the LoRA list could not be read again: ${e.message}`));
        }
    }

    // ---------- popups and questions ----------

    popup(headHtml, bodyHtml) {
        this.root.querySelector('.vsp-pop')?.remove();
        let pop = document.createElement('div');
        pop.className = 'vsp-pop';
        pop.dataset.at = `${this.sel}/${this.readDoc().clips.length}`; // render() keeps it open while clip and clip count are the same
        pop.innerHTML = `<div class="ph">${headHtml}<span class="vsp-spacer"></span><button class="vsp-btn small vsp-popclose">Close (Esc)</button></div>${bodyHtml}`;
        pop.querySelector('.vsp-popclose').addEventListener('click', () => pop.remove());
        this.root.appendChild(pop);
        return pop;
    }

    /** A question with buttons; resolves to the clicked button's text, or null on Esc/Close. */
    ask(text, buttons) {
        return new Promise(resolve => {
            let pop = this.popup(`<span>${this.esc(text)}</span>`, `<div class="ph">${buttons.map(b => `<button class="vsp-btn" data-b="${this.esc(b)}">${this.esc(b)}</button>`).join('')}</div>`);
            pop.style.inset = '35% 30% auto 30%';
            let done = value => {
                pop.remove();
                resolve(value);
            };
            pop.querySelectorAll('[data-b]').forEach(b => b.addEventListener('click', () => done(b.dataset.b)));
            pop.querySelector('.vsp-popclose').addEventListener('click', () => resolve(null));
            new MutationObserver((m, obs) => {
                if (!pop.isConnected) {
                    obs.disconnect();
                    resolve(null);
                }
            }).observe(this.root, { childList: true });
        });
    }

    /** Unsaved changes: Save / Don't save / Cancel. Resolves true when it is fine to go on. */
    async okToLeave() {
        if (this.proj.line?.length || this.starting) {
            if (await this.ask(`${this.proj.line.length} still waiting to be made. They will not be made when you leave this project.`, ['Leave', 'Cancel']) != 'Leave') {
                return false;
            }
            this.proj.line = [];
        }
        if (!this.proj.dirty) {
            return true;
        }
        let answer = await this.ask(`Save the changes to ${this.proj.name || 'this project'}?`, ['Save', 'Don\'t save', 'Cancel']);
        if (answer == 'Save') {
            return await this.save(false);
        }
        return answer == 'Don\'t save';
    }

    // ---------- project files ----------

    /** Takes the uploaded data out of a clip; project pictures and picked files stay as their path. What cannot be kept goes to saveProblems. */
    stripClip(clip, ci) {
        let pics = this.proj.pictures;
        this.saveProblems = this.saveProblems || [];
        clip.references = (clip.references || []).filter(ref => {
            let name = ref.uploadedMedia?.fileName;
            let path = name && pics.find(p => this.baseName(p) == name);
            if (path && ref.kind == 'image') {
                ref.vspPicture = path;
                ref.uploadedMedia.data = '';
                return true;
            }
            // VideoStages holds the upload's data only in this page (its 'vst-browser-media:' handle) - it cannot go into the file
            if (`${ref.uploadedMedia?.data || ''}`.startsWith('vst-browser-media:')) {
                this.saveProblems.push(`Clip ${ci + 1}: reference ${name || ref.source} is not a project picture - left out of the file`);
                return false;
            }
            return true;
        });
        // keyframe pictures: kept as the project picture's path, like references
        (clip.keyframes || []).forEach((k, ki) => {
            let name = k.uploadedImage?.fileName;
            let path = name && pics.find(p => this.baseName(p) == name);
            if (path) {
                k.vspPicture = path;
                k.uploadedImage.data = '';
            }
            else if (`${k.uploadedImage?.data || ''}`.startsWith('vst-browser-media:')) {
                this.saveProblems.push(`Clip ${ci + 1}: keyframe ${ki} picture ${name || ''} is not a project picture - saved without its picture`);
                k.uploadedImage = null;
            }
        });
        // video and sound files: kept as their path (owner: "by path")
        let byPath = (holder, key, what) => {
            let m = holder?.[key];
            if (!m || (!m.data && !m.fileName)) {
                return;
            }
            let path = m.fileName && this.proj.media[m.fileName];
            if (path) {
                m.vspPath = path;
                m.data = '';
            }
            else if (`${m.data}`.startsWith('vst-browser-media:')) {
                this.saveProblems.push(`Clip ${ci + 1}: ${what} ${m.fileName || ''} was not picked by path - saved without it`);
                holder[key] = null;
            }
        };
        byPath(clip, 'initVideo', 'source video');
        byPath(clip, 'uploadedAudio', 'audio file');
    }

    projectFile() {
        let doc = this.readDoc();
        let pics = this.proj.pictures;
        let vs = JSON.parse(JSON.stringify(doc));
        this.saveProblems = [];
        vs.clips.forEach((clip, ci) => this.stripClip(clip, ci));
        return {
            version: 2,
            note: this.proj.note || '',
            start_picture: this.startsWithPicture(),
            per_clip: !!this.proj.perClip,
            no_sound: !!this.proj.noSound,
            media: this.proj.media,
            pictures: pics,
            project_fields: this.proj.project_fields,
            speakers: this.proj.speakers || [],
            film: this.proj.film || '',
            run: this.proj.run || null,
            takes: doc.clips.map(c => this.proj.takes?.[c.id] || null),
            starts: doc.clips.map(c => this.proj.starts?.[c.id] || null),
            seeds: doc.clips.map(c => this.proj.seeds?.[c.id] || null),
            enabled: doc.clips.map(c => !!this.proj.enabled?.[c.id]),
            approved: doc.clips.map(c => !!this.proj.approved?.[c.id]),
            clips: doc.clips.map(c => this.proj.fields[c.id] || { template: this.RAW, raw: this.clipBody(doc.clips.indexOf(c)) || '' }),
            videostages: vs,
            prompt: this.promptInput().value
        };
    }

    /** File name + note (owner 2026-12-23: a note of their own, shown in the Open list). Resolves to {name, note}, or null on Esc/Close. */
    askSave(folder, name) {
        return new Promise(resolve => {
            let pop = this.popup(`<span style="font-weight:600">Save as</span><span class="vsp-soft">${this.esc(folder)}</span>`,
                `<div class="vsp-saveas"><label>File name<input type="text" class="sn" value="${this.esc(name)}"></label>`
                + `<label>Note (shown in the Open list)<input type="text" class="st" value="${this.esc(this.proj.note || '')}"></label>`
                + `<div><button class="vsp-btn sb">Save</button></div></div>`);
            pop.style.inset = '30% 25% auto 25%';
            let nameBox = pop.querySelector('.sn'), noteBox = pop.querySelector('.st');
            let done = () => {
                let given = { name: nameBox.value.trim(), note: noteBox.value.trim() };
                if (!given.name) {
                    nameBox.focus();
                    return;
                }
                resolve(given);
                pop.remove();
            };
            pop.querySelector('.sb').addEventListener('click', done);
            pop.addEventListener('keydown', e => {
                if (e.key == 'Enter' && e.target.tagName == 'INPUT') {
                    e.preventDefault();
                    done();
                }
            });
            new MutationObserver((m, obs) => {
                if (!pop.isConnected) {
                    obs.disconnect();
                    resolve(null);
                }
            }).observe(this.root, { childList: true });
            (nameBox.value ? noteBox : nameBox).focus();
        });
    }

    async save(askName) {
        let name = this.proj.name, note = this.proj.note || '';
        if (askName || !name) {
            let list;
            try {
                list = await this.request('VSPanelProjects', {});
            }
            catch (e) {
                this.fail(e.message);
                return false;
            }
            let given = await this.askSave(list.folder, name || this.saveName());
            if (!given || !given.name) {
                return false;
            }
            name = given.name;
            note = given.note;
            if (!name.toLowerCase().endsWith('.h3.json')) {
                name += '.h3.json';
            }
            if (list.files.some(f => f.name.toLowerCase() == name.toLowerCase()) && name != this.proj.name && !confirm(`${name} already exists. Replace it?`)) {
                return false;
            }
        }
        try {
            this.proj.note = note;
            let d = await this.request('VSPanelSave', { name, data: JSON.stringify(this.projectFile(), null, 1) });
            this.proj.name = d.name;
            this.proj.dirty = false;
            this.saveProj();
            this.render();
            if (this.saveProblems.length) {
                this.fail(`MoviePanel, saved ${d.name}, but:\n` + this.saveProblems.join('\n'));
            }
            return true;
        }
        catch (e) {
            this.fail(e.message);
            return false;
        }
    }

    /** ComfyUI's lists for the workflow, from this Swarm's own ComfyUI. own = for the Toolbox's own nodes, not for the node pack. */
    async comfyLists(own = false) {
        let info = async node => {
            let answer = await fetch(`/ComfyBackendDirect/api/object_info/${node}`);
            if (!answer.ok) {
                throw new Error(`ComfyUI did not answer (${answer.status}) - is it running?`);
            }
            return (await answer.json())[node];
        };
        let names = ['UNETLoader', 'LoraLoaderModelOnly', 'VAELoader', 'CLIPLoader', 'ModelAttentionBackend', own ? 'SwarmKSampler' : 'H3StudioContextKSampler', ...(own ? ['ToolboxH3Keep'] : [])];
        let [unet, lora, vae, clip, attention, segment, film] = await Promise.all(names.map(info));
        if (own && !film) {
            throw new Error('the ComfyUI of this PC does not have the Toolbox H3 nodes. They load when Swarm starts; its log says why if they did not.');
        }
        if (!segment) {
            throw new Error('the node pack ComfyUI-H3-TimelineLongVideos is not installed in the ComfyUI of this PC.');
        }
        let list = (node, field) => {
            let f = node?.input?.required?.[field] || [];
            return Array.isArray(f[0]) ? f[0] : f[1]?.options || [];
        };
        return {
            unet: list(unet, 'unet_name'), lora: list(lora, 'lora_name'), vae: list(vae, 'vae_name'), clip: list(clip, 'clip_name'),
            attention: list(attention, 'attention'), sampler: list(segment, 'sampler_name'), scheduler: list(segment, 'scheduler')
        };
    }

    /** Copies a project picture into ComfyUI's input folder. Returns the name ComfyUI knows it by. Not into a subfolder: Load Image lists only
     * the folder itself and calls the rest "Media input missing". No overwrite: ComfyUI keeps an identical file and numbers a different one. */
    async pictureToComfy(path) {
        let form = new FormData();
        form.append('image', await (await fetch(await this.image(path))).blob(), this.baseName(path));
        form.append('type', 'input');
        let answer = await fetch('/ComfyBackendDirect/api/upload/image', { method: 'POST', body: form });
        if (!answer.ok) {
            throw new Error(`ComfyUI did not take the picture ${this.baseName(path)} (${answer.status}).`);
        }
        let d = await answer.json();
        return d.subfolder ? `${d.subfolder}/${d.name}` : d.name;
    }

    /** A workflow in ComfyUI's own list, the Workflows bar on the left of the Comfy tab (owner 2026-12-23: "why not where i can load them
     * easily in swarm comfy tab?"). ComfyUI reads that list when the page loads and on the round arrow above it. */
    workflowUrl(name) {
        return `/ComfyBackendDirect/api/userdata/${encodeURIComponent(`workflows/${name}.json`)}`;
    }

    async workflowExists(name) {
        let answer = await fetch(this.workflowUrl(name), { cache: 'no-store' });
        if (!answer.ok && answer.status != 404) {
            throw new Error(`ComfyUI's workflow list did not answer (${answer.status}).`);
        }
        return answer.ok;
    }

    async writeWorkflow(name, workflow) {
        let answer = await fetch(`${this.workflowUrl(name)}?overwrite=true`, { method: 'POST', body: JSON.stringify(workflow) });
        if (!answer.ok) {
            throw new Error(`ComfyUI did not save ${name} (${answer.status}).`);
        }
    }

    /** The node pack's timeline keeps its switches and seeds in this browser, not in the workflow, and puts its remembered seeds over the
     * file's. Owner 2026-12-23: "Yes, set them too": clips 1..n enabled, locks closed, the file's seeds, old Approve marks cleared.
     * The timeline reads them when the page loads. */
    setTimeline(seeds) {
        let read = key => {
            try {
                return JSON.parse(localStorage.getItem(key)) || {};
            }
            catch (e) {
                return {}; // unreadable: the timeline could not use it either, it is written anew
            }
        };
        let modes = read('h3studio_seedmode'), kept = read('h3studio_seeds');
        seeds.forEach((seed, k) => {
            modes[k + 1] = 'fixed';
            kept[k + 1] = seed;
        });
        localStorage.setItem('h3studio_enabled', JSON.stringify(seeds.map((s, k) => k + 1)));
        localStorage.setItem('h3studio_seedmode', JSON.stringify(modes));
        localStorage.setItem('h3studio_seeds', JSON.stringify(kept));
        localStorage.setItem('h3studio_approved', '[]');
    }

    /** The project's size, and the nearest one that H3 can make. */
    filmSize(doc) {
        let core = this.coreDims();
        let wanted = doc.width >= 32 && doc.height >= 32 ? { width: doc.width, height: doc.height } : { width: core.width, height: core.height };
        return { wanted, size: { width: Math.round(wanted.width / 32) * 32, height: Math.round(wanted.height / 32) * 32 } };
    }

    /** The open project (as it is on screen) in the form VSWorkflow needs, or null when it has something the workflow cannot do: that is on
     * screen then. own = for the Toolbox's own nodes. one = only clip one.index, with the prompt and settings of one.snap. */
    async workflowParts(own = false, one = null) {
        let doc = this.readDoc();
        if (one) {
            let now = doc.clips[one.index];
            doc.clips[one.index] = Object.assign({}, one.snap.clip, { id: now.id, boundaryOut: now.boundaryOut, boundaryOutOverlap: now.boundaryOutOverlap });
        }
        let on = id => { // a Swarm field's value, null when its switch is off
            let el = document.getElementById(`input_${id}`), toggle = document.getElementById(`input_${id}_toggle`);
            return el && (!toggle || toggle.checked) && `${el.value}`.trim() !== '' ? el.value : null;
        };
        let { clips, problems } = VSWorkflow.collect(doc, this.splitPrompt(this.promptInput().value), i => this.nextSeed(doc.clips[i].id), i => one ? one.snap.text : this.workflowText(i, doc),
            ref => this.proj.pictures.find(p => this.baseName(p) == ref.uploadedMedia?.fileName), own, one ? one.index : null);
        if (own && !one && !problems.length) {
            problems.push(...VSWorkflow.joinProblems(clips));
        }
        let fps = Math.round(parseFloat(this.fpsInput()?.value) || 24);
        if (fps != VSWorkflow.FPS) {
            problems.push(`Swarm's Video FPS is ${fps}, the workflow always makes ${VSWorkflow.FPS}.`);
        }
        let negative = (document.getElementById('input_negativeprompt')?.value || '').trim();
        if (clips.every(c => c.video || c.cfg == 1)) {
            negative = ''; // has no effect at CFG 1
        }
        else if (/[<{}]/.test(negative)) {
            problems.push('The negative prompt has <...> or { } in it, ComfyUI does not know that.');
        }
        let files = null;
        if (!problems.length) {
            let resolved = VSWorkflow.resolve(clips, await this.comfyLists(own), own);
            files = resolved.files;
            problems.push(...resolved.problems);
        }
        if (problems.length) {
            this.fail(`MoviePanel: ${own ? 'nothing started' : 'no workflow saved'}. The workflow cannot do this:\n` + problems.join('\n'));
            return null;
        }
        let { wanted, size } = this.filmSize(doc);
        return { clips, files, negative, size, wanted, shift: parseFloat(on('sigmashift') ?? '12') };
    }

    async picturesToComfy(clips) {
        let pictures = {};
        for (let path of new Set(clips.flatMap(c => c.pictures))) {
            pictures[path] = await this.pictureToComfy(path);
        }
        return pictures;
    }

    /** "Generate without VS": the film made by the Toolbox's own nodes, VideoStages is not used (owner 2026-12-23: "can we ditch VS? meaning,
     * can the panel talk to the flow instead?"). It goes through Swarm's own Generate, only with the finished workflow in place of the page's
     * settings; the video comes back like every other one. */
    async generateOwn() {
        try {
            let parts = await this.workflowParts(true);
            if (!parts) {
                return;
            }
            let { clips, files, negative, size, shift } = parts;
            if (clips.some(c => c.video)) {
                await this.versionsReady();
                for (let c of clips.filter(x => x.video)) {
                    let v = await this.takeSource(c.index);
                    if (!v) {
                        return;
                    }
                    if (v.info.width != size.width || v.info.height != size.height) {
                        this.fail(`MoviePanel: nothing started: Clip ${c.index + 1}'s video is ${v.info.width} × ${v.info.height}, the project ${size.width} × ${size.height}. Set the project to the video's size.`);
                        return;
                    }
                    Object.assign(c, v.info.made, { index: c.index, folder: v.folder });
                }
                let problems = VSWorkflow.joinProblems(clips);
                clips.forEach((c, k) => c.lock > clips[k - 1]?.length && problems.push(`Clip ${clips[k - 1].index + 1}: shorter than the ${c.lock} frames that the next clip takes over`));
                if (problems.length) {
                    this.fail('MoviePanel: nothing started:\n' + problems.join('\n'));
                    return;
                }
            }
            let shown = clips.find(c => !c.video) || clips[0]; // a finished video may not say what it was made with
            let doc = this.readDoc();
            clips.filter(c => !c.video).forEach(c => this.setStart(c, this.startsWithPicture(c.index, doc) && !this.isContinued(c.index, doc), this.cropOf(c.index, doc)));
            let workflow = VSWorkflow.film({ clips, files, pictures: await this.picturesToComfy(clips), width: size.width, height: size.height, shift, negative, sound: !this.proj.noSound });
            clips.filter(c => !c.video).forEach(c => this.seedUsed(doc.clips[c.index].id, c.seed));
            this.saveProj();
            this.close();
            // null = left out: VideoStages checks its data at every start and stops it over a picture it lost ("Reselect browser-local ...")
            mainGenHandler.doGenerate({ videostages: null }, {}, input => {
                for (let key of Object.keys(input)) {
                    delete input[key];
                }
                // model, seed, size and text are only for Swarm's display, the file's name and its info; ComfyUI gets everything from the workflow.
                // The model is the first clip's: the page's own Model field showed one that was not in the film at all (owner 2026-12-24).
                Object.assign(input, {
                    images: 1, comfyworkflowraw: JSON.stringify(workflow), noloadmodels: true, seed: shown.seed, width: size.width, height: size.height,
                    prompt: clips.map(c => c.text).filter(x => x).join('\n\n'), ...(shown.model ? { model: shown.model.replace(/\\/g, '/').replace(/\.safetensors$/i, '') } : {}),
                    extra_metadata: { film_clips: VSWorkflow.filmInfo(clips, shift, files) }
                });
            });
        }
        catch (e) {
            this.fail(`MoviePanel: nothing started: ${e.message}`);
        }
    }

    /** "Save as Comfy workflow": the open project as a ComfyUI workflow, in ComfyUI's own workflow list. */
    async saveWorkflow() {
        try {
            let parts = await this.workflowParts();
            if (!parts) {
                return;
            }
            let { clips, files, negative, size, wanted, shift } = parts;
            let name = (this.proj.name || this.saveName() || 'project').replace(/\.h3\.json$/i, '');
            if (await this.workflowExists(name) && await this.ask(`${name} is already in ComfyUI's workflow list. Replace it?`, ['Replace', 'Cancel']) != 'Replace') {
                return;
            }
            let workflow = VSWorkflow.build({ clips, files, pictures: await this.picturesToComfy(clips), width: size.width, height: size.height, shift, negative });
            await this.writeWorkflow(name, workflow);
            this.setTimeline(clips.map(c => c.seed));
            let frames = clips.map((c, k) => VSWorkflow.newFrames(c.seconds, k == 0 || !c.lock));
            let notes = [`Clips: ${clips.map((c, k) => `${c.index + 1} = ${this.tenth(frames[k] / VSWorkflow.FPS)} s`).join(', ')} (H3 only does certain lengths, rounded up)`,
                `Seeds: ${clips.map(c => c.seed).join(', ')} (new ones, except where the clip's padlock is closed)`];
            if (size.width != wanted.width || size.height != wanted.height) {
                notes.push(`Size: ${size.width} × ${size.height} instead of ${wanted.width} × ${wanted.height} (steps of 32)`);
            }
            let doc = this.readDoc(), starts = clips.map(c => c.index).filter(i => i > 0 && !this.isContinued(i, doc) && this.startsWithPicture(i, doc) || this.cropOf(i, doc));
            if (starts.length) {
                notes.push(`Not in the workflow: starting with the picture itself (Clip ${starts.map(n => n + 1).join(', ')}), there it is only a reference`);
            }
            let ownLoras = [...document.getElementById('input_loras')?.selectedOptions || []].map(o => o.value).filter(v => v);
            if (ownLoras.length) {
                notes.push(`Not in the workflow: the LoRAs picked in Swarm's own LoRA list (${ownLoras.join(', ')})`);
            }
            let pop = this.popup(`<span style="font-weight:600">Workflow saved</span>`, `<div class="vsp-saveas"><label>Name<input type="text" readonly value="${this.esc(name)}"></label>`
                + `<div>1. Reload this page (F5) - the timeline reads its switches and seeds only then.<br>2. Comfy tab: Workflows in the bar on the left, click the name.<br>3. Click ComfyUI's Run (the timeline's orange Generate always takes new seeds).</div>`
                + notes.map(t => `<div class="vsp-soft">${this.esc(t)}</div>`).join('') + `</div>`);
            pop.style.inset = '30% 25% auto 25%';
        }
        catch (e) {
            this.fail(`MoviePanel: no workflow saved: ${e.message}`);
        }
    }

    async newProject() {
        if (!await this.okToLeave()) {
            return;
        }
        this.proj = this.freshProject();
        this.saveProj();
        this.writeDoc({ schemaVersion: 11, clips: [] });
        let parts = this.splitPrompt(this.promptInput().value);
        parts.segs = parts.segs.filter(s => s.kind != 'videoclip');
        parts.lead = parts.lead.trimEnd();
        this.writePrompt(this.joinPrompt(parts));
        this.sel = 0;
        this.nextTemplate = 'first_clip';
        this.render();
    }

    /** '3 clips, 7 + 7 + 8 s, <LoRAs>, no turbo' */
    projectLine(info) {
        let n = info.clip_count;
        let parts = [`${n} clip${n == 1 ? '' : 's'}`];
        if (info.clips.length) {
            parts.push(info.clips.map(c => `${c.duration}${c.skipped ? ' (skipped)' : ''}`).join(' + ') + ' s');
            let loras = info.loras.map(l => l.split(/[\\/]/).pop().replace(/\.safetensors$/i, ''));
            parts.push(...loras);
            if (!loras.some(l => /turbo/i.test(l))) {
                parts.push('no turbo');
            }
        }
        return parts.join(', ');
    }

    projectRow(f) {
        let i = f.info;
        let about = i.error ? `<span class="vsp-pbad">${this.esc(i.error)}</span>`
            : `${i.note ? `<span class="pnote">${this.esc(i.note)}</span>` : ''}<span>${this.esc(this.projectLine(i))}</span><span class="vsp-soft ptext">${this.esc(i.text)}</span>`;
        // an earlier state shows when and why it was kept instead of its long file name
        let title = f.when ? `${f.when} · ${f.why == 'saved' ? 'the file before a Save wrote over it' : 'the state before a Make'}` : f.name;
        let more = f.earlier ? `<button class="vsp-btn small" data-earlier="${this.esc(f.name)}" title="The states this project had before: the file before each Save, and the state before each Make">Earlier saves (${f.earlier})</button>` : '';
        return `<div class="prow" data-n="${this.esc(f.name)}"><div class="ppic" data-pic="${this.esc(i.picture ? this.localPath(i.picture) : '')}">${i.picture ? '…' : 'no picture'}</div>`
            + `<div class="pinfo"><span class="pname">${this.esc(title)}</span>${f.when ? '' : `<span class="vsp-soft">${this.esc(f.modified)}</span>`}${about}${more ? `<span>${more}</span>` : ''}</div></div>`;
    }

    /** The earlier states of one project (owner 2026-12-25: "save versioning...?"), newest first. Picking one opens it as the project's present,
     * unsaved state. */
    async earlierList(name, limit = 50) {
        let list;
        try {
            list = await this.request('VSPanelEarlier', { name, limit });
        }
        catch (e) {
            this.fail(e.message);
            return;
        }
        let rest = list.total - list.files.length;
        let pop = this.popup(`<span style="font-weight:600">Earlier saves of ${this.esc(name)}</span><span class="vsp-soft">${this.esc(list.folder)} · opens as unsaved changes, the project file stays until you press Save</span>`,
            `<div class="prows">${list.files.map(f => this.projectRow(f)).join('') || '<span class="vsp-soft">none kept</span>'}`
            + (rest > 0 ? `<div><button class="vsp-btn" data-all="1">Show the ${rest} older ones too</button></div>` : '') + `</div>`);
        this.fillProjectPics(pop);
        pop.querySelector('.prows').addEventListener('click', async e => {
            let row = e.target.closest('[data-n]');
            if (e.target.closest('[data-all]')) {
                this.earlierList(name, 0);
            }
            else if (row) {
                pop.remove();
                await this.openProject(name == this.UNSAVED ? '' : name, row.dataset.n);
            }
        });
    }

    /** Before clips are made: the state as it is now goes to the History folder (owner 2026-12-25: "autosave also a thing i had in mind, but not
     * without versioning"). The project file is not touched. A failure is said; the Make goes on. */
    keepState() {
        let data, problems = this.saveProblems;
        try {
            data = JSON.stringify(this.projectFile(), null, 1);
        }
        catch (e) {
            this.fail(`MoviePanel: the state before this Make was not kept: ${e.message}`);
            return;
        }
        finally {
            this.saveProblems = problems;
        }
        this.request('VSPanelKeep', { name: this.proj.name || '', data }).catch(e => this.fail(e.message));
    }

    /** The rows' pictures, four at a time, until the list is closed. */
    async fillProjectPics(pop) {
        let boxes = [...pop.querySelectorAll('.ppic')].filter(b => b.dataset.pic);
        let work = async () => {
            while (boxes.length && pop.isConnected) {
                let box = boxes.shift(), path = box.dataset.pic;
                try {
                    this.thumbs[path] ??= await this.request('VSPanelThumb', { path });
                    let d = this.thumbs[path];
                    if (d.missing) {
                        delete this.thumbs[path];
                        box.textContent = 'picture not found';
                        box.title = path;
                    }
                    else {
                        box.innerHTML = `<img src="${d.image}">`;
                    }
                }
                catch (e) {
                    box.textContent = e.message;
                }
            }
        };
        await Promise.all([work(), work(), work(), work()]);
    }

    async openList() {
        let list;
        try {
            list = await this.request('VSPanelProjects', { details: true });
        }
        catch (e) {
            this.fail(e.message);
            return;
        }
        // a project that was never saved has no row here: its kept states get a button of their own
        let unsaved = list.unsaved && !list.files.some(f => f.name.toLowerCase() == `${this.UNSAVED}.h3.json`.toLowerCase())
            ? `<div><button class="vsp-btn small" data-earlier="${this.UNSAVED}" title="States kept before a Make while the project had no file yet">Earlier states of projects that were never saved (${list.unsaved})</button></div>` : '';
        let pop = this.popup(`<span style="font-weight:600">Open a project</span><span class="vsp-soft">${this.esc(list.folder)}</span>`,
            `<div class="prows">${unsaved}${list.files.map(f => this.projectRow(f)).join('') || '<span class="vsp-soft">no project files</span>'}</div>`);
        this.fillProjectPics(pop);
        pop.querySelector('.prows').addEventListener('click', async e => {
            let row = e.target.closest('[data-n]'), earlier = e.target.closest('[data-earlier]');
            if (earlier) {
                this.earlierList(earlier.dataset.earlier);
            }
            else if (row) {
                pop.remove();
                await this.openProject(row.dataset.n);
            }
        });
    }

    /** Reads the pictures, video and sound files a saved project names by path back into its VideoStages data. */
    async fillFiles(vs, problems) {
        if (!this.hasVs()) {
            this.ownFiles(vs);
            return;
        }
        for (let clip of vs.clips || []) {
            let keep = [];
            for (let ref of clip.references || []) {
                if (ref.vspPicture) {
                    let path = this.localPath(ref.vspPicture);
                    delete ref.vspPicture;
                    try {
                        ref.uploadedMedia.data = await this.image(path);
                        keep.push(ref);
                    }
                    catch (e) {
                        problems.push(`reference ${path} left out: ${e.message}`);
                    }
                }
                else {
                    keep.push(ref);
                }
            }
            clip.references = keep;
            for (let [ki, k] of (clip.keyframes || []).entries()) {
                if (k.vspPicture) {
                    let path = this.localPath(k.vspPicture);
                    delete k.vspPicture;
                    try {
                        k.uploadedImage.data = await this.image(path);
                    }
                    catch (e) {
                        k.uploadedImage = null;
                        problems.push(`keyframe ${ki} picture ${path} left out: ${e.message}`);
                    }
                }
            }
            for (let [key, what] of [['initVideo', 'source video'], ['uploadedAudio', 'audio file']]) {
                let m = clip[key];
                if (m?.vspPath) {
                    let path = this.localPath(m.vspPath);
                    delete m.vspPath;
                    try {
                        m.data = await this.media(path);
                    }
                    catch (e) {
                        clip[key] = null;
                        problems.push(`${what} ${path} left out: ${e.message}`);
                    }
                }
            }
        }
    }

    /** All media in VideoStages' data that it holds only in the open page: [{data: 'vst-browser-media:...', fileName}]. */
    heldMedia(value, found = []) {
        if (value && typeof value == 'object') {
            if (`${value.data ?? ''}`.startsWith(this.HELD)) {
                found.push(value);
            }
            Object.values(value).forEach(v => this.heldMedia(v, found));
        }
        return found;
    }

    /** The pictures of the clips (references, keyframes) that VideoStages holds only in the open page. */
    heldPictures(doc) {
        return doc.clips.flatMap(c => [...(c.references || []).filter(r => r.kind == 'image').map(r => r.uploadedMedia), ...(c.keyframes || []).map(k => k.uploadedImage)])
            .filter(m => `${m?.data ?? ''}`.startsWith(this.HELD));
    }

    mediaKey(m) {
        return `${m.data} ${m.fileName}`;
    }

    /** A picture was just written with its data: as soon as VideoStages has swapped that for its short handle, the handle is known to be good. */
    async learnHandles(el, names) {
        for (let i = 0; i < 50; i++) {
            if (el !== this.dataInput()) {
                return; // Swarm built its fields anew meanwhile
            }
            if (!el.value.includes('"data:')) {
                this.heldPictures(this.readDoc()).filter(m => names.has(m.fileName)).forEach(m => this.goodMedia.add(this.mediaKey(m)));
                return;
            }
            await new Promise(r => setTimeout(r, 50));
        }
    }

    /** After a reload VideoStages knows only the names of its uploaded pictures and stops every start with "Reselect browser-local
     * VideoStages media" (owner 2026-12-24: "THIS is inevitable, or fixable?"). The project's pictures are then read from their files again.
     * Looked at once a second and before Generate, not only when the page comes up: Swarm and VideoStages put other copies of the project back
     * later on, with other handles (same day, after a restart). A picture that is fine is just written again and keeps its handle. */
    async fillPictures() {
        let el = this.dataInput();
        if (!el || !el.value.includes(this.HELD) || el.value == this.picturesSeen) {
            return;
        }
        let key = m => this.mediaKey(m);
        let missing = doc => this.heldPictures(doc).filter(m => !this.goodMedia.has(key(m)) && this.proj.pictures.some(p => this.baseName(p) == m.fileName));
        let pictures = {}, problems = [];
        for (let name of new Set(missing(this.readDoc()).map(m => m.fileName))) {
            let path = this.proj.pictures.find(p => this.baseName(p) == name);
            this.fillTries[name] = (this.fillTries[name] || 0) + 1;
            if (this.fillTries[name] > 5) {
                if (this.fillTries[name] == 6) {
                    problems.push(`${path}: VideoStages does not keep it`);
                }
                continue;
            }
            try {
                pictures[name] = await this.image(path);
            }
            catch (e) {
                this.fillTries[name] = 6; // said once
                problems.push(`${path}: ${e.message}`);
            }
        }
        let doc = this.readDoc();
        let back = new Set(missing(doc).filter(m => pictures[m.fileName]));
        if (back.size) {
            let good = new Set(this.heldPictures(doc).filter(m => this.goodMedia.has(key(m))));
            this.heldMedia(doc).forEach((m, i) => {
                if (back.has(m)) {
                    m.data = pictures[m.fileName];
                }
                else if (!this.filledOnce && !good.has(m)) {
                    // Lost with the reload and no project picture. It gets a name of its own: VideoStages numbers its media from 1 again, so the
                    // old number would now show one of the new pictures.
                    m.data = `${this.HELD}lost-${i}`;
                }
            });
            this.writeDoc(doc);
            await this.learning;
            back.forEach(m => this.goodNow(m.fileName) && delete this.fillTries[m.fileName]);
            if (this.isOpen()) {
                this.render();
            }
        }
        this.filledOnce = true;
        this.picturesSeen = missing(this.readDoc()).some(m => (this.fillTries[m.fileName] || 0) < 6) ? null : this.dataInput()?.value;
        if (problems.length) {
            this.fail('MoviePanel: these project pictures could not be put back into VideoStages:\n' + problems.join('\n'));
        }
    }

    goodNow(name) {
        return this.heldPictures(this.readDoc()).filter(m => m.fileName == name).every(m => this.goodMedia.has(this.mediaKey(m)));
    }

    /** VideoStages' own test, the one it does at every start: true when it lost a picture that its data names. */
    mediaLost() {
        if (!this.dataInput()?.value.includes(this.HELD)) {
            return false;
        }
        this.testingMedia = true;
        try {
            mainGenHandler.getGenInput({}, {});
            return false;
        }
        catch (e) {
            return `${e?.message}`.includes('Reselect browser-local');
        }
        finally {
            this.testingMedia = false;
        }
    }

    /** VideoStages puts its "Reselect browser-local ..." on the screen whenever anything collects the page's settings, not only at Generate: other
     * extensions do, and mediaLost here does (owner 2026-12-24, after a refresh: "the point would be to not get a fucking error popup").
     * Held back while the panel can still put the pictures back; shown when it could not. */
    holdMediaMessage() {
        let show = window.showError, panel = this;
        window.showError = function(message, ...rest) {
            if (`${message}`.includes('Reselect browser-local VideoStages media')) {
                if (panel.testingMedia) {
                    return; // the panel's own test: never on the screen
                }
                if (!panel.mediaGone) {
                    panel.testedData = null; // looked at within a second
                    return;
                }
            }
            return show.call(this, message, ...rest);
        };
    }

    /** Swarm switches a group on when one of its fields changes, also when a script writes it: every edit in the panel ticked VideoStages again
     * (owner 2026-12-24: "VS enabled itself again"). After a script's write the switch goes back to how it was; the switch itself still works. */
    keepSwitch() {
        for (let type of ['change', 'focus']) {
            window.addEventListener(type, e => {
                if (e.isTrusted || !e.target.closest?.('#input_group_content_videostages')) {
                    return;
                }
                let toggle = document.getElementById('input_group_content_videostages_toggle');
                if (!toggle || toggle.checked) {
                    return;
                }
                // added now, it runs after Swarm's own listener on the field
                e.target.addEventListener(type, () => {
                    if (toggle.checked) {
                        toggle.checked = false;
                        doToggleGroup('input_group_content_videostages');
                    }
                }, { once: true });
            }, true);
        }
    }

    /** Once a second: data that VideoStages has not been tested with yet is tested, and lost pictures are put back at once. */
    async lookForLost() {
        await this.picturesReady();
        let value = this.dataInput()?.value;
        if (!value || value == this.testedData || this.lookingForLost || value.includes('"data:')) {
            return;
        }
        this.lookingForLost = true;
        try {
            if (this.mediaLost()) {
                await this.refillLost();
            }
            this.testedData = this.dataInput()?.value;
        }
        finally {
            this.lookingForLost = false;
        }
    }

    /** Every Generate, whatever button starts it, first makes sure that VideoStages has its pictures, and puts lost ones back. Owner 2026-12-24 about
     * "Reselect browser-local VideoStages media" after a restart: "now THAT is unacceptable". goodMedia is only what the panel believes: old data that
     * came back while a picture was being put in had the same file name and counted as there. */
    guardGenerate() {
        if (typeof mainGenHandler == 'undefined' || typeof mainGenHandler?.doGenerate != 'function') {
            setTimeout(() => this.guardGenerate(), 250);
            return;
        }
        let start = mainGenHandler.doGenerate, panel = this;
        mainGenHandler.doGenerate = function(...args) {
            if (args[0]?.videostages === null || !panel.mediaLost()) {
                return start.apply(this, args);
            }
            panel.refillLost().then(() => start.apply(this, args)).catch(e => panel.fail(`MoviePanel: nothing started: ${e.message}`));
        };
    }

    /** Puts the pictures back until VideoStages' own test passes; after 8 tries its message comes up as before. */
    async refillLost() {
        this.mediaGone = false;
        for (let i = 0; i < 8 && this.mediaLost(); i++) {
            if (i) {
                await new Promise(r => setTimeout(r, 500));
            }
            await this.filling;
            this.goodMedia.clear();
            // a file that could not be read is tried and named once, not 8 times
            this.fillTries = i ? Object.fromEntries(Object.entries(this.fillTries).filter(([, n]) => n >= 6)) : {};
            this.picturesSeen = null;
            await this.picturesReady();
        }
        this.mediaGone = this.mediaLost();
    }

    /** Runs fillPictures, one at a time. Not in the first 3 s: for 2 s after a reload VideoStages puts its own saved data back over every change. */
    picturesReady() {
        return this.filling ??= (async () => {
            try {
                await new Promise(r => setTimeout(r, Math.max(0, (this.fillFrom ?? 0) - Date.now())));
                await this.fillPictures();
            }
            catch (e) {
                if (this.fillFailed != e.message) {
                    this.fillFailed = e.message;
                    this.fail(`MoviePanel: the pictures could not be put back into VideoStages: ${e.message}`);
                }
            }
            finally {
                this.filling = null;
            }
        })();
    }

    /** earlier = the name of one of the project's earlier states in the History folder: that state is opened as the project's present, unsaved
     * state; the project file itself stays as it is until Save. */
    async openProject(name, earlier = null) {
        if (!await this.okToLeave()) {
            return;
        }
        let file;
        try {
            await this.loadTemplates();
            let d = await this.request('VSPanelOpen', earlier ? { name: earlier, earlier: true } : { name });
            file = JSON.parse(d.data);
            name = earlier ? name : d.name;
        }
        catch (e) {
            this.fail(e.message);
            return;
        }
        let problems = [];
        let pictures = (file.pictures || []).map(p => this.localPath(p));
        let continued = [];
        let fieldList = (file.clips || []).map((c, i) => {
            c = JSON.parse(JSON.stringify(c));
            if (c.template == this.CONTINUED) {
                c.template = 'next_clip'; // here the join says it; a builder project has no joins, so it is set below
                continued.push(i);
            }
            if (c.template != this.RAW && !this.templates[c.template]) {
                problems.push(`template '${c.template}' not found - its clip is shown as text`);
            }
            return c;
        });
        let proj = { name, note: file.note || '', startPicture: file.start_picture !== false, perClip: file.per_clip === true, noSound: file.no_sound === true, pictures, project_fields: file.project_fields || {}, speakers: file.speakers || [], fields: {}, media: file.media || {}, film: file.film || '', takes: {}, starts: {}, seeds: {}, enabled: {}, approved: {}, run: null, line: [], dirty: false };
        try {
            if (file.videostages) {
                let vs = file.videostages;
                await this.fillFiles(vs, problems);
                this.writeDoc(vs);
                this.writePrompt(file.prompt ?? this.promptInput().value);
            }
            else {
                // a project from the H3 Prompt Builder: no VideoStages data - one VideoStages clip per builder clip, the first picture as every clip's reference (as the builder's videos were made)
                this.writeDoc({ schemaVersion: 11, clips: [] });
                let parts = this.splitPrompt(this.promptInput().value);
                parts.segs = parts.segs.filter(s => s.kind != 'videoclip');
                parts.lead = parts.lead.trimEnd();
                this.writePrompt(this.joinPrompt(parts));
                for (let i = 0; i < fieldList.length; i++) {
                    this.minimaxModel(await this.addVsClip());
                }
                if (continued.some(i => i > 0)) {
                    this.editDoc(d => continued.filter(i => i > 0).forEach(i => d.clips[i - 1].boundaryOut = 'continue'));
                }
                if (pictures.length) {
                    try {
                        let ref = await this.referenceFor(pictures[0]);
                        let doc = this.readDoc();
                        doc.clips.forEach((clip, i) => clip.references = [Object.assign({}, ref, { id: `${ref.id}_${i}` })]);
                        this.writeDoc(doc);
                    }
                    catch (e) {
                        problems.push(`picture ${pictures[0]} not set as reference: ${e.message}`);
                    }
                }
            }
            let doc = this.readDoc();
            doc.clips.forEach((clip, i) => {
                if (fieldList[i]) {
                    proj.fields[clip.id] = fieldList[i];
                }
                if (file.takes?.[i]) {
                    proj.takes[clip.id] = file.takes[i];
                }
                if (file.starts?.[i]) {
                    proj.starts[clip.id] = file.starts[i];
                }
                if (file.seeds?.[i]) {
                    proj.seeds[clip.id] = file.seeds[i];
                }
                if (file.enabled?.[i]) {
                    proj.enabled[clip.id] = true;
                }
                if (file.approved?.[i]) {
                    proj.approved[clip.id] = true;
                }
            });
            if (file.run && proj.takes) {
                let clip = doc.clips.find(c => proj.takes[c.id]?.key == file.run.key);
                proj.run = clip ? Object.assign({}, file.run, { clip: clip.id }) : null; // was running when it was saved: watchRun looks how it ended
                this.quiet = 0;
            }
            this.proj = proj;
            if (!file.videostages) {
                doc.clips.forEach((clip, i) => this.writeClip(i));
                this.proj.dirty = false;
            }
            if (earlier) {
                this.proj.dirty = true; // not what the project file holds
            }
            this.saveProj();
        }
        catch (e) {
            problems.push(e.message);
        }
        this.sel = 0;
        this.render();
        this.showVersions();
        if (problems.length) {
            this.fail(`MoviePanel, opening ${name}:\n` + problems.join('\n'));
        }
    }

    /** Is this picture among the project pictures? */
    hasPicture(path) {
        return this.proj.pictures.includes(this.localPath(path));
    }

    /** Pic Box 'To panel', until 2026-12-24 'Use as reference'. No project or an empty one: a new project, the picture in the project pictures AND
     * as Clip 0's reference. A project open: the picture only joins the pictures. The panel is NOT opened (owner 2026-12-25: "another thing i
     * didn't order / on add to panel, it switches to the panel / so adding THREE gets to be a chore"). */
    async useAsReference(path) {
        if (!this.dataInput()) {
            this.fail('Pic box: the page is still loading.');
            return;
        }
        path = this.localPath(path);
        let doc;
        try {
            doc = this.readDoc();
        }
        catch (e) {
            this.fail(`MoviePanel: VideoStages' data could not be read (${e.message}).`);
            return;
        }
        if (doc.clips.length == 0 && this.proj.pictures.length == 0) {
            this.proj = this.freshProject();
            this.proj.pictures = [path];
            this.saveProj();
            await this.addClip('first_clip');
            await this.setReference(0, path);
        }
        else if (!this.proj.pictures.includes(path)) {
            this.proj.pictures.push(path);
            this.markDirty();
            this.render();
        }
    }

    // ---------- open / close ----------

    open() {
        if (!this.dataInput()) {
            this.fail('MoviePanel: the page is still loading.');
            return;
        }
        this.root.classList.add('show');
        this.render();
        this.showVersions();
        this.loadTemplates().then(() => this.render(), e => this.fail(`MoviePanel: ${e.message}`));
        this.loadModels().then(() => this.render(), e => this.fail(`MoviePanel: the model list could not be read, a MiniMax H3 model can be missing in it: ${e.message}`));
        if (!this.loras) {
            this.loadLoras().then(() => this.render(), e => this.fail(`MoviePanel: the LoRA list could not be read: ${e.message}`));
        }
    }

    /** The kept versions are read when the panel opens or another project comes up. */
    showVersions() {
        this.loadVersions().then(news => news && this.render(), e => this.fail(`MoviePanel: the kept clips could not be listed: ${e.message}`));
    }

    close() {
        if (this.big?.clip) {
            this.closeBig(); // a clip would go on playing unseen
        }
        this.keepBoxHeights();
        this.root.querySelector('.vsp-pop')?.remove();
        this.root.classList.remove('show');
    }

    isOpen() {
        return this.root?.classList.contains('show');
    }

    toggle() {
        this.isOpen() ? this.close() : this.open();
    }

    // ---------- rendering ----------

    projLabel() {
        let name = this.proj.name || '(not saved yet)';
        return this.esc(name) + (this.proj.dirty ? ' <span class="vsp-dirty">● unsaved</span>' : '');
    }

    fold(id, name, sum, body, open = true, extra = '', unused = false) {
        let isOpen = this.folds[id] ?? open;
        return `<div class="vsp-fold${isOpen ? '' : ' closed'}${unused ? ' unused' : ''}" data-fold="${id}"><div class="fh"><span class="arrow">${isOpen ? '▾' : '▸'}</span>`
            + `<span class="name">${name}</span><span class="sum">${this.esc(sum)}</span><span class="hacts">${extra}</span></div><div class="fb">${body}</div></div>`;
    }

    opts(list, current) {
        let values = list.map(o => typeof o == 'string' ? { v: o, l: o } : o);
        if (current !== undefined && current !== null && !values.some(o => o.v == current)) {
            values.unshift({ v: current, l: current === '' ? '' : `${current} (not in the list)` });
        }
        return values.map(o => `<option value="${this.esc(o.v)}"${o.v == current ? ' selected' : ''}>${this.esc(o.l)}</option>`).join('');
    }

    selectOptions(id) {
        return [...(document.getElementById(id)?.options || [])].map(o => ({ v: o.value, l: o.label || o.value }));
    }

    /** Swarm's "Video Model" list, and with it every MiniMax H3 model Swarm knows. Swarm leaves an H3 file with "ref2va" in its name out of
     * that list (T2IParamTypes.cs, isVideoModel), so a model was missing here (owner 2026-12-25: "the downloaded new ... are not there, why?"). */
    videoModels() {
        let full = (typeof coreModelMap != 'undefined' && coreModelMap['Stable-Diffusion']) || [];
        let values = (getParamById('videomodel')?.values || []);
        let list = values.map(v => full.find(f => f.startsWith(v + '.')) || v);
        let more = (this.h3Models || []).filter(name => !list.includes(name));
        return more.length ? [...list, ...more].sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1) : list;
    }

    /** Read at every opening of the panel: a model downloaded meanwhile is there without loading the page again. */
    async loadModels() {
        let d = await this.request('ListModels', { path: '', depth: 20, subtype: 'Stable-Diffusion', sortBy: 'Name', allowRemote: true, sortReverse: false, dataImages: false });
        this.h3Models = (d.files || []).filter(f => f.compat_class == 'minimax-h3').map(f => f.name);
    }

    // ---------- output size: VideoStages' own rules (dimensionPresets.ts, dimensionSnap.ts, rootDefaults.ts, settingsPanel.ts) ----------

    /** Swarm's own size, as VideoStages takes it when the timeline uses the image resolution. */
    coreDims() {
        let val = (...ids) => ids.map(id => document.getElementById(id)).find(e => e)?.value;
        let num = (v, d) => { let n = parseFloat(v); return isNaN(n) ? d : n; };
        let width = Math.max(32, Math.round(num(val('input_width', 'input_aspectratiowidth'), 1024)));
        let height = Math.max(32, Math.round(num(val('input_height', 'input_aspectratioheight'), 1024)));
        let ratio = (document.getElementById('input_aspectratio')?.value || '').trim();
        let sideIn = document.getElementById('input_sidelength'), sideToggle = document.getElementById('input_sidelength_toggle');
        let side = sideIn && (!sideToggle || sideToggle.checked) ? Math.max(32, Math.round(num(sideIn.value, 1024))) : null;
        let dims = ratio && ratio != 'Custom' && side !== null ? this.dimsFor(ratio, side) : null;
        return { width: dims?.width ?? width, height: dims?.height ?? height, ratio, side };
    }

    dimsFor(ratioId, side) {
        let r = this.ASPECTS.find(a => a.id == ratioId);
        if (!r) {
            return null;
        }
        let even = v => { let f = Math.floor(v); return Math.abs(v - f - 0.5) <= Number.EPSILON * Math.abs(v) * 2 ? (f % 2 == 0 ? f : f + 1) : Math.round(v); };
        let s = Math.max(1, isFinite(side) ? side : 1);
        return { width: even(r.w * s / 512 / 16) * 16, height: even(r.h * s / 512 / 16) * 16 };
    }

    sideFor(ratioId, width, height) {
        let clampSide = v => Math.min(4096, Math.max(32, v));
        let r = this.ASPECTS.find(a => a.id == ratioId);
        if (!r) {
            return clampSide(Math.round(Math.sqrt(width * height) / 32) * 32);
        }
        let scale = Math.sqrt(Math.max(1, width) * Math.max(1, height) / (r.w * r.h));
        return clampSide(Math.round(scale * 512 / 32) * 32);
    }

    snapDims(width, height, multiple = 32) {
        let w = Math.max(1, isFinite(width) ? width : 1), h = Math.max(1, isFinite(height) ? height : 1);
        let grid = Math.min(4096, Math.max(32, Math.round(isFinite(multiple) ? multiple : 0)));
        let cl = v => Math.min(4096, Math.max(grid, v));
        let fw = cl(Math.floor(w / grid) * grid), cw = cl(Math.ceil(w / grid) * grid), fh = cl(Math.floor(h / grid) * grid), ch = cl(Math.ceil(h / grid) * grid);
        let score = c => Math.abs(Math.log(c.width / c.height) - Math.log(w / h)) + 0.15 * Math.abs(Math.log(c.width * c.height / (w * h)));
        let best = null, bestScore = 0;
        for (let c of [{ width: fw, height: fh }, { width: cw, height: fh }, { width: fw, height: ch }, { width: cw, height: ch }]) {
            let s = score(c);
            if (!best || s < bestScore - 1e-12 || (Math.abs(s - bestScore) <= 1e-12 && c.width * c.height > best.width * best.height)) {
                best = c;
                bestScore = s;
            }
        }
        return best;
    }

    matchAspect(width, height, multiple) {
        let w = Math.round(width), h = Math.round(height);
        let exact = this.ASPECTS.find(a => { let [n, d] = a.id.split(':').map(Number); return Math.abs(w * d - h * n) < 0.5; });
        if (exact) {
            return exact.id;
        }
        for (let a of this.ASPECTS) {
            let est = this.sideFor(a.id, w, h);
            for (let off of [-64, -32, 0, 32, 64]) {
                let raw = this.dimsFor(a.id, est + off);
                let s = raw && this.snapDims(raw.width, raw.height, multiple);
                if (s && s.width == w && s.height == h) {
                    return a.id;
                }
            }
        }
        return null;
    }

    /** VideoStages' own "Dimension Snap" setting (kept by VideoStages in the browser): 'disabled', 32 or 64. */
    dimSnap() {
        try {
            let v = JSON.parse(localStorage.getItem('videostages.timeline.authoringSettings') || '{}').dimensionSnap;
            return v === 32 || v === 64 ? v : 'disabled';
        }
        catch (e) {
            return 'disabled';
        }
    }

    setDimSnap(value) {
        let all;
        try {
            all = JSON.parse(localStorage.getItem('videostages.timeline.authoringSettings') || '{}');
        }
        catch (e) {
            all = {};
        }
        all.dimensionSnap = value;
        localStorage.setItem('videostages.timeline.authoringSettings', JSON.stringify(all));
    }

    /** The grid sizes snap to: 32 for MiniMax (LTX clips can need more - VideoStages works that out itself), or the Dimension Snap. */
    snapMultiple() {
        let snap = this.dimSnap();
        return snap == 'disabled' ? 32 : Math.max(32, snap);
    }

    fpsInput() {
        return document.getElementById('input_videofps') || document.getElementById('input_videoframespersecond');
    }

    outputSeconds(doc) {
        let text = document.getElementById('videostages-editor')?.textContent || '';
        let m = text.match(/([\d.]+)\s*s output/);
        return m ? `${m[1]} s output` : `${doc.clips.reduce((s, c) => s + (c.duration || 0), 0)} s of clips`;
    }

    clipCard(clip, i, doc) {
        let f = this.proj.fields[clip.id];
        let text = f ? (f.template == this.RAW ? f.raw : (f.values?.action || '')) : (this.clipBody(i) || '');
        let shot = f && f.template != this.RAW ? [f.values?.shot, f.values?.angle].filter(x => x).join(' ') : '';
        let hue = typeof clip.hue == 'number' ? `hsl(${clip.hue} 60% 55%)` : '#7855e1';
        return `<div class="vsp-clip${i == this.sel ? ' sel' : ''}${clip.skipped ? ' skipped' : ''}" data-clip="${i}" style="--hue:${hue}">`
            + `<span class="vsp-x x" data-delclip="${i}" title="Delete clip">✕</span><span class="n">${i + 1}</span>`
            + `<div class="meta">${(clip.stages || []).length} stage · ${clip.duration} s · ${this.esc(f ? f.template : 'no fields')}${clip.skipped ? ' · skipped' : ''}</div>`
            + `<div class="ptxt">${this.esc([shot, text].filter(x => x).join(' · ').replace(/\s+/g, ' ')) || '&nbsp;'}</div>${this.cardVersion(clip, i, doc)}</div>`;
    }

    picsHtml() {
        return this.proj.pictures.map((p, i) => `<div class="vsp-pic" title="${this.esc(p)}"><img data-pic="${this.esc(p)}" alt=""><span class="vsp-x" data-delpic="${i}" title="Remove from the project">✕</span>`
            + `<div>${this.esc(this.baseName(p))}</div></div>`).join('') || '<span class="vsp-hint">none yet - Pic box… below, or Add…</span>';
    }

    fieldInput(fl, f, clipId) {
        let vals = f.values || {};
        let id = `vsp_fld_${fl.name}`;
        if (fl.kind == 'camera') {
            let pick = (key, list) => `<select data-val="${key}">${this.opts(['', ...list, { v: '\u0001', l: 'type own…' }], vals[key] ?? '')}</select>`;
            return `<div class="vsp-f full"><label>Camera</label><div class="vsp-camera3">${pick('camera', this.choices.camera || [])}${pick('amplitude', this.choices.amplitude || [])}${pick('speed', this.choices.speed || [])}</div>`
                // owner 2026-12-25: "and that box is still not resizable" - a text box like Kept/Sound, its height kept per clip
                + `<textarea rows="2" data-val="camera_of" data-box="${clipId}:camera_of" style="margin-top:6px" placeholder="${vals.camera ? "of what / on what: of the woman's face" : 'of what / on what (pick a camera first)'}"${vals.camera ? '' : ' disabled'}>${this.esc(vals.camera_of || '')}</textarea></div>`;
        }
        let value = fl.project ? (this.proj.project_fields[fl.name] ?? fl.def) : (vals[fl.name] ?? fl.def);
        let label = fl.name[0].toUpperCase() + fl.name.substring(1) + (fl.project ? ' (project)' : '');
        let data = fl.project ? `data-pval="${fl.name}"` : `data-val="${fl.name}"`;
        if (fl.kind == 'choice') {
            return `<div class="vsp-f"><label for="${id}">${label}</label><select id="${id}" ${data}>${this.opts(['', ...this.choices[fl.name], { v: '\u0001', l: 'type own…' }], value)}</select></div>`;
        }
        if (fl.name == 'action') {
            return `<div class="vsp-f full"><label for="${id}">${label}</label><textarea id="${id}" rows="4" ${data} data-box="${clipId}:action">${this.esc(value)}</textarea></div>`;
        }
        if (['subjects', 'kept', 'sound', 'music'].includes(fl.name)) {
            // owner: "music field is a joke, NOTHING fits in there", "'kept' is a one-liner that doesn't expand" - full width, wraps, resizable like Action
            return `<div class="vsp-f full"><label for="${id}">${label}</label><textarea id="${id}" rows="${fl.name == 'subjects' ? 2 : 3}" ${data} data-box="${clipId}:${fl.name}">${this.esc(value)}</textarea></div>`;
        }
        return `<div class="vsp-f"><label for="${id}">${label}</label><input type="text" id="${id}" ${data} value="${this.esc(value)}"></div>`;
    }

    copyPromptHtml(i) {
        let others = this.readDoc().clips.map((c, k) => k).filter(k => k != i);
        return others.length ? `<div class="vsp-f"><label>Copy prompt from</label><select data-copyprompt="1" title="Fills this clip's prompt fields with those of another clip, as a new [next]"><option value="">Clip …</option>${others.map(k => `<option value="${k}">Clip ${k + 1}</option>`).join('')}</select></div>` : '';
    }

    promptSection(clip, i) {
        let f = this.proj.fields[clip.id];
        let body = this.clipBody(i);
        let tmplOpts = [...this.TEMPLATES, { v: this.RAW, l: 'text (no fields)' }];
        if (!f) {
            let txt = body ?? '';
            let inner = `<div class="vsp-hint">This clip has no panel fields (made in VideoStages, or before the panel). Its prompt as text - or pick a template to fill fields instead.</div>`
                + `<div class="vsp-grid"><div class="vsp-f"><label>Template</label><select data-tmpl="1">${this.opts(['', ...tmplOpts], '')}</select></div>${this.copyPromptHtml(i)}</div>`
                + `<div class="vsp-f full"><label>Clip prompt</label><textarea rows="10" data-raw="1" data-box="${clip.id}:raw">${this.esc(txt)}</textarea></div>`;
            return this.fold('prompt', `Prompt · Clip ${i + 1}`, 'text', inner);
        }
        let continued = this.isContinued(i, this.readDoc()), rendered = this.renderClip(f, continued);
        let outside = body !== null && !this.isOwnText(body, f, continued);
        if (body !== null && !outside) {
            rendered = body; // an older version's own text
        }
        let inner = `<div class="vsp-grid"><div class="vsp-f"><label>Template</label><select data-tmpl="1">${this.opts(tmplOpts, f.template)}</select></div>${this.copyPromptHtml(i)}</div>`;
        if (f.template == this.RAW) {
            inner += `<div class="vsp-f full"><label>Clip prompt</label><textarea rows="10" data-raw="1" data-box="${clip.id}:raw">${this.esc(f.raw || '')}</textarea></div>`;
        }
        else {
            let text = this.templates[f.template] || '';
            inner += `<div class="vsp-grid" style="margin-top:6px">${this.fieldsOf(text).map(fl => this.fieldInput(fl, f, clip.id)).join('')}</div>`;
            let unknown = this.unknownSpeakers(f);
            if (unknown.length) {
                inner += `<div class="vsp-warn">${unknown.join(', ')}: not in the Speakers list below, or without "who" there. ${unknown.length == 1 ? 'Its' : 'Their'} lines are not written out for H3, and Make refuses the clip.</div>`;
            }
            if (outside) {
                inner += `<div class="vsp-warn">This clip's prompt has text that the fields cannot hold (lines or words outside the template). It is used as it stands here; the next change in a field above writes the fields' text over it.</div>`;
            }
            inner += `<div class="vsp-f full" style="margin-top:6px"><label>Clip prompt as it goes to Swarm - you can type here, the fields above follow</label><textarea rows="6" data-finaltext="1" data-box="${clip.id}:final">${this.esc(outside ? body : rendered)}</textarea></div>`;
        }
        let sum = f.template == this.RAW ? 'text' : `${f.template} · ${[f.values?.shot, f.values?.angle].filter(x => x).join(' ')}`;
        return this.fold('prompt', `Prompt · Clip ${i + 1}`, sum, inner);
    }

    /** The join between two clip cards in the left column: the same list and overlap as in the Join section, for the clip above it. */
    joinRow(clip, i) {
        let mode = clip.boundaryOut || 'cut';
        return `<div class="vsp-join">↓ <select data-join="${i}" title="How Clip ${i + 1} joins Clip ${i + 2}">${this.opts(['cut', 'continue', 'crossfade'], mode)}</select>${mode == 'cut' ? '' : ` <input type="number" min="0" step="1" data-joinov="${i}" title="Overlap (frames)" value="${clip.boundaryOutOverlap ?? 0}"> f`} ↓</div>`;
    }

    joinSection(clip, i, doc) {
        if (i >= doc.clips.length - 1) {
            return '';
        }
        let mode = clip.boundaryOut || 'cut';
        let inner = `<div class="vsp-grid"><div class="vsp-f"><label>Join to Clip ${i + 2}</label><select data-clip-key="boundaryOut">${this.opts(['cut', 'continue', 'crossfade'], mode)}</select></div>`
            + `<div class="vsp-f"><label>Overlap (frames)</label><input type="number" min="0" step="1" data-clip-key="boundaryOutOverlap" data-num="1" value="${clip.boundaryOutOverlap ?? 0}"></div>`
            + `<div class="vsp-f chk"><input type="checkbox" id="vsp_carry" data-clip-key="boundaryOutCarryAudio"${clip.boundaryOutCarryAudio ? ' checked' : ''}><label for="vsp_carry">Carry audio</label></div></div>`;
        return this.fold('join', `Join → Clip ${i + 2}`, `${mode}${mode == 'cut' ? '' : ' · ' + (clip.boundaryOutOverlap ?? 0) + ' f'}`, inner);
    }

    clipSettings(clip, i) {
        let inner = `<div class="vsp-grid">`
            + `<div class="vsp-f"><label>Duration (s)</label><input type="number" min="1" step="0.5" data-clip-key="duration" data-num="1" value="${clip.duration}"></div>`
            + `<div class="vsp-f"><label>Reference resize</label><select data-clip-key="refFraming">${this.opts([{ v: 'crop', l: 'Crop' }, { v: 'stretch', l: 'Stretch' }, { v: 'fit', l: 'Fit (black padding)' }, { v: 'fit-green', l: 'Fit (green padding)' }], clip.refFraming)}</select></div>`
            + `<div class="vsp-f"><label>Reference image size</label><select data-clip-key="h3ReferenceImageSize">${this.opts([{ v: 'match', l: 'Match generation' }, { v: 'max', l: 'Max' }], clip.h3ReferenceImageSize)}</select></div>`
            + `<div class="vsp-f"><label>Text encoder</label><select data-clip-key="h3TextEncoder">${this.opts([{ v: 'default', l: 'Default' }, { v: '8b', l: '8B' }, { v: '4b', l: '4B' }], clip.h3TextEncoder)}</select></div>`
            // as VideoStages: the first clip cannot be skipped (shown only to take a skip off again)
            + (i > 0 || clip.skipped ? `<div class="vsp-f chk" title="The video ends before this clip: this clip and all after it are left out, their settings stay"><input type="checkbox" id="vsp_skip" data-clip-key="skipped"${clip.skipped ? ' checked' : ''}><label for="vsp_skip">Skip from here on</label></div>` : '')
            + this.startHtml(clip, i)
            + `<div class="vsp-f chk"><input type="checkbox" id="vsp_seedvr" data-clip-key="useSeedVr"${clip.useSeedVr ? ' checked' : ''}><label for="vsp_seedvr">Use SeedVR</label></div>`
            + `<div class="vsp-f"><label>Step Method</label><select data-clip-key="customSteps">${this.opts([{ v: 'normal', l: 'Normal' }, { v: 'custom', l: 'Custom' }], clip.customSteps ? 'custom' : 'normal')}</select></div></div>`;
        return this.fold('clipset', 'Clip settings', `${clip.duration} s · ${clip.refFraming} · ${clip.customSteps ? 'custom' : 'normal'} steps`, inner);
    }

    /** "Start with the picture itself" (on unless switched off in this project). Owner 2026-12-24: "we are nowhere NEAR the quality of august" -
     * the August films had the picture as their first frame, the panel's only as a reference that H3 paints anew. */
    startsWithPicture(i = 0, doc = null) {
        return i == 0 ? this.proj.startPicture !== false : !!this.proj.starts?.[(doc || this.readDoc()).clips[i].id]?.on;
    }

    /** The project picture that is the clip's first reference, or null. */
    firstPicture(clip) {
        let ref = clip.references?.[0], name = ref?.kind == 'image' && ref.uploadedMedia?.fileName;
        return name && this.proj.pictures.find(p => this.baseName(p) == name) || null;
    }

    /** The part of the first picture that clip i starts on: {picture, x, y, width, height} in the picture's pixels; null = the whole picture.
     * It belongs to that picture: another one as the first makes it void. */
    cropOf(i, doc) {
        let clip = doc.clips[i], crop = this.proj.starts?.[clip.id]?.crop;
        return crop && this.startsWithPicture(i, doc) && this.firstPicture(clip) == crop.picture ? JSON.parse(JSON.stringify(crop)) : null;
    }

    /** For VSWorkflow.film: whether clip c starts on its first picture, and on which part of it. */
    setStart(c, on, crop) {
        c.start = !!on && c.pictures.length > 0;
        if (c.start && crop && this.baseName(crop.picture) == this.baseName(c.pictures[0])) {
            c.crop = { x: crop.x, y: crop.y, width: crop.width, height: crop.height };
        }
    }

    /** "Start with the picture itself" with its "Choose part": the first clip, and one after a cut or crossfade (owner 2026-12-24: a cut to a
     * close-up came out of the text "simply not"; a clip that continues has the end of the clip before as its start). */
    startHtml(clip, i) {
        let doc = this.readDoc();
        if (this.isContinued(i, doc)) {
            return '';
        }
        let on = this.startsWithPicture(i, doc), crop = this.cropOf(i, doc), part = '';
        if (on && this.firstPicture(clip)) {
            part = `<div class="vsp-f full"><div class="vsp-startpart"><button class="vsp-btn small" data-cropstart="1" title="Drag a frame in the film's shape over the picture: the clip starts on that part">Choose part…</button>`
                + `<span class="vsp-soft">${crop ? this.cropText(crop, this.filmSize(doc).size) : 'whole picture'}</span></div>`
                + (crop ? `<div class="vsp-part" style="aspect-ratio:${crop.width}/${crop.height}" title="The clip starts on this"><img data-pic="${this.esc(crop.picture)}" data-part="${crop.x} ${crop.y} ${crop.width} ${crop.height}" alt=""></div>` : '')
                + (i > 0 && this.proj.fields[clip.id]?.template == 'next_clip' ? `<div class="vsp-hint">The template next_clip says that the picture's framing is not kept. first_clip tells H3 that the clip starts on it.</div>` : '') + `</div>`;
        }
        else if (on) {
            part = `<div class="vsp-f full"><div class="vsp-hint">No picture in References yet.</div></div>`;
        }
        return `<div class="vsp-f chk" title="Generate without VS: ${i ? 'the clip' : 'the film'}'s first frame is this clip's first picture, cut to the film's shape. Off: the picture is only a reference, H3 paints its own version."><input type="checkbox" id="vsp_startpic" data-startpic="1"${on ? ' checked' : ''}><label for="vsp_startpic">Start with the picture itself</label></div>${part}`;
    }

    cropText(crop, size) {
        let up = size.width / crop.width;
        return `part ${crop.width} × ${crop.height}, ${up > 1.05 ? `enlarged ${up.toFixed(1)}×` : 'not enlarged'}`;
    }

    /** The first picture with a frame in the film's shape: inside it a drag moves it, at a corner it changes its size, outside it draws a new one. */
    async chooseCrop() {
        let proj = this.proj, doc = this.readDoc(), i = this.sel, clip = doc.clips[i], path = this.firstPicture(clip), size = this.filmSize(doc).size;
        let old = this.cropOf(i, doc), img = new Image();
        try {
            img.src = await this.image(path);
            await img.decode();
        }
        catch (e) {
            this.fail(`MoviePanel: ${this.baseName(path)} cannot be shown: ${e.message}`);
            return;
        }
        if (proj !== this.proj || this.readDoc().clips[this.sel]?.id != clip.id) {
            return;
        }
        let W = img.naturalWidth, H = img.naturalHeight, ratio = size.width / size.height, most = Math.min(W, H * ratio), least = Math.min(64, most);
        let pop = this.popup(`<span style="font-weight:600">Clip ${i + 1} starts on this part</span><span class="vsp-soft">drag inside: move · corner: size · outside: new frame</span>`,
            `<div class="vsp-crop"><div class="cp"><div class="cf"><i data-c="00"></i><i data-c="10"></i><i data-c="01"></i><i data-c="11"></i></div></div></div>`
            + `<div class="ph"><button class="vsp-btn use">Use this part</button><button class="vsp-btn whole">Whole picture</button><span class="vsp-soft info"></span></div>`);
        let view = pop.querySelector('.vsp-crop'), box = pop.querySelector('.cp'), frame = pop.querySelector('.cf');
        img.draggable = false;
        box.prepend(img);
        let f = { x: 0, y: 0, w: 0 };
        let set = (x, y, w) => {
            f.w = Math.max(least, Math.min(most, w));
            f.x = Math.max(0, Math.min(W - f.w, x));
            f.y = Math.max(0, Math.min(H - f.w / ratio, y));
            Object.assign(frame.style, { left: `${f.x / W * 100}%`, top: `${f.y / H * 100}%`, width: `${f.w / W * 100}%`, height: `${f.w / ratio / H * 100}%` });
            pop.querySelector('.info').textContent = this.cropText(result(), size);
        };
        let result = () => {
            let width = Math.round(f.w), height = Math.min(H, Math.round(f.w / ratio));
            return { picture: path, x: Math.min(W - width, Math.round(f.x)), y: Math.min(H - height, Math.round(f.y)), width, height };
        };
        // from the fixed corner a to the mouse p, in the film's shape, never past the picture's edge
        let span = (a, p) => {
            let right = p.x >= a.x, down = p.y >= a.y;
            let w = Math.max(Math.abs(p.x - a.x), Math.abs(p.y - a.y) * ratio);
            w = Math.max(least, Math.min(w, right ? W - a.x : a.x, (down ? H - a.y : a.y) * ratio));
            set(right ? a.x : a.x - w, down ? a.y : a.y - w / ratio, w);
        };
        view.addEventListener('mousedown', e => {
            e.preventDefault();
            if (e.button != 0) {
                return;
            }
            let at = ev => {
                let r = box.getBoundingClientRect();
                return { x: Math.max(0, Math.min(W, (ev.clientX - r.left) / r.width * W)), y: Math.max(0, Math.min(H, (ev.clientY - r.top) / r.height * H)) };
            };
            let from = at(e), was = { ...f }, corner = e.target.dataset.c, go;
            if (corner) {
                let a = { x: corner[0] == '1' ? was.x : was.x + was.w, y: corner[1] == '1' ? was.y : was.y + was.w / ratio };
                go = p => span(a, p);
            }
            else if (e.target == frame) {
                go = p => set(was.x + p.x - from.x, was.y + p.y - from.y, was.w);
            }
            else {
                go = p => span(from, p);
            }
            let moved = false;
            let move = ev => {
                moved = moved || Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 3; // a mere click changes nothing
                if (moved) {
                    go(at(ev));
                }
            };
            let up = () => {
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
            };
            document.addEventListener('mousemove', move);
            document.addEventListener('mouseup', up);
        });
        let fit = () => {
            let s = Math.min(view.clientWidth / W, view.clientHeight / H);
            Object.assign(box.style, { width: `${W * s}px`, height: `${H * s}px` });
        };
        new ResizeObserver(fit).observe(view);
        fit();
        let use = crop => {
            pop.remove();
            Object.assign((this.proj.starts ??= {})[clip.id] ??= { on: true }, { crop });
            this.markDirty();
            this.render(true);
        };
        pop.querySelector('.use').addEventListener('click', () => use(result()));
        pop.querySelector('.whole').addEventListener('click', () => use(null));
        if (old) {
            set(old.x, old.y, old.width);
        }
        else {
            set((W - most / 2) / 2, (H - most / 2 / ratio) / 2, most / 2);
        }
    }

    /** VideoStages' rule (stagePanel.ts): a refine stage regenerates the frames of the stage before it - every stage from S1 on
     * (unless S1 makes the picture from an audio-only S0), and S0 of a clip with a source video. */
    isRefine(clip, si) {
        let stage = clip.stages[si];
        let fromAudio = si == 1 && !!clip.stages[0]?.audioOnly;
        return (si >= 1 && (!fromAudio || !!clip.initVideo)) || (si == 0 && !!clip.initVideo && stage.skipped !== true && !stage.audioOnly);
    }

    /** Every stage of every clip, except stage si of the selected clip, that does not have this LoRA yet. */
    stagesWithoutLora(doc, si, name) {
        let stages = doc.clips.flatMap((c, ci) => (c.stages || []).filter((s, i) => ci != this.sel || i != si));
        return stages.filter(s => !(s.loras || []).some(l => this.loraKey(l.name) == this.loraKey(name)));
    }

    /** "Add to others": the LoRA with its strength goes into all other stages of all clips; one that has it already stays as it is. */
    addLoraToOthers(si, li) {
        this.editDoc(doc => {
            let lora = doc.clips[this.sel].stages[si].loras[li];
            for (let stage of this.stagesWithoutLora(doc, si, lora.name)) {
                stage.loras = (stage.loras || []).concat([JSON.parse(JSON.stringify(lora))]);
            }
        });
        this.render(true);
    }

    /** Copies the settings that "Same for all clips" keeps alike (all, or only the given one) from one stage to another. */
    copyShared(from, to, only = null) {
        if (!from || !to || from === to) {
            return;
        }
        for (let { key, own } of this.SHARED.filter(s => !only || s.key == only)) {
            for (let k of own ? [key, `${key}Enabled`] : [key]) {
                if (from[k] === undefined) {
                    delete to[k];
                }
                else {
                    to[k] = from[k];
                }
            }
        }
    }

    /** The shared settings in which clips differ, one text per clip: ['Clip 1: comfy kitchen attention']. A clip is compared with what most
     * clips have, with two clips the second with the first. Skipped clips do not count. */
    clipDifferences(doc) {
        let clips = doc.clips.map((c, i) => ({ c, i })).filter(x => x.c.skipped !== true), found = {};
        for (let si = 0; si < Math.max(0, ...clips.map(x => (x.c.stages || []).length)); si++) {
            let have = clips.filter(x => x.c.stages?.[si]);
            for (let { key, own, text } of this.SHARED) {
                let value = x => {
                    let s = x.c.stages[si];
                    return own ? (s[`${key}Enabled`] === true && s[key] && s[key] != 'None' ? `${s[key]}` : '') : `${s[key] ?? ''}`;
                };
                let counts = new Map();
                have.forEach(x => counts.set(value(x), (counts.get(value(x)) || 0) + 1));
                let usual = [...counts].reduce((a, b) => b[1] > a[1] ? b : a, ['', 0])[0];
                have.filter(x => value(x) != usual).forEach(x => (found[x.i] ??= []).push(text(value(x)) + (si ? ` (S${si})` : '')));
            }
        }
        return Object.keys(found).map(i => `Clip ${+i + 1}: ${found[i].join(', ')}`);
    }

    /** Beside the Generate buttons, so that a leftover in one clip cannot hide. */
    differHtml(doc) {
        if (this.proj.perClip) {
            return ''; // "Same for all clips" is off: the clips differ on purpose (owner 2026-12-24: "why would it say that?")
        }
        let list = this.clipDifferences(doc);
        return list.length ? `<span class="vsp-differ" title="${this.esc('The clips do not all have the same settings:\n' + list.join('\n'))}">⚠ ${this.esc(list.join(' · '))}</span>` : '';
    }

    stagesSection(clip, doc) {
        let models = this.videoModels();
        let samplers = this.selectOptions('input_sampler'), schedulers = this.selectOptions('input_scheduler'), ups = this.selectOptions('input_refinerupscalemethod');
        let inner = (clip.stages || []).map((s, si) => {
            let loras = (s.loras || []).map((l, li) => {
                let prev = this.loraPreview(l.name);
                let others = doc.clips.reduce((n, c) => n + (c.stages || []).length, 0) - 1;
                let missing = this.stagesWithoutLora(doc, si, l.name).length;
                let toOthers = others < 1 ? '' : `<button class="vsp-btn small" data-loraothers="${si}:${li}" style="margin-top:3px"${missing ? '' : ' disabled'} title="${missing ? `Adds it with this strength to all other clips and stages that do not have it (${missing})` : 'All other clips and stages have it already'}">Add to others</button>`;
                return `<div class="vsp-lora">${prev ? `<img class="vsp-thumb" src="${prev}">` : `<div class="vsp-thumb"></div>`}`
                    + `<div class="vsp-lname">${this.esc(this.baseName(l.name))}<small>${this.esc(l.name)}</small>${toOthers}</div>`
                    + `<input type="number" step="0.05" data-lora="${si}:${li}" value="${l.weight}"><span class="vsp-x" data-dellora="${si}:${li}" title="Remove">✕</span></div>`;
            }).join('');
            let num = (key, label, step) => `<div class="vsp-f"><label>${label}</label><input type="number" step="${step}" data-stage="${si}" data-skey="${key}" value="${s[key] ?? ''}"></div>`;
            return `<div class="vsp-stage"><div class="st">Stage S${si}<span class="vsp-soft">${this.esc(this.baseName(s.model || ''))}</span><span class="vsp-spacer"></span>`
                + `<label class="vsp-soft"><input type="checkbox" data-stage="${si}" data-skey="skipped"${s.skipped ? ' checked' : ''}> skip</label>`
                + ((clip.stages.length > 1) ? `<span class="vsp-x" data-delstage="${si}" title="Delete stage">✕</span>` : '') + `</div>`
                // owner 2026-12-22: "Add the warning" - under 8 steps without a Turbo LoRA gives poor results (only a warning)
                + ((s.steps < 8 && !(s.loras || []).some(l => /^minimax\/turbo\//i.test(l.name || ''))) ? `<div class="vsp-stepwarn" style="font-size:12px;color:#e0b060;margin:4px 0">${s.steps} steps without a LoRA from MINIMAX/Turbo - expect poor results</div>` : '')
                + `<div class="vsp-grid"><div class="vsp-f full"><label>Model</label><select data-stage="${si}" data-skey="model">${this.opts(models, s.model)}</select></div>`
                + num('steps', 'Steps', 1) + num('cfgScale', 'CFG scale', 0.1)
                + `<div class="vsp-f"><label>Sampler</label><select data-stage="${si}" data-skey="sampler">${this.opts(samplers, s.sampler)}</select></div>`
                + `<div class="vsp-f"><label>Scheduler</label><select data-stage="${si}" data-skey="scheduler">${this.opts(schedulers, s.scheduler)}</select></div>`
                // VideoStages' stagePanel.ts: Audio Only on the first stage
                + (si == 0 ? `<div class="vsp-f chk"><input type="checkbox" id="vsp_audioonly" data-stage="0" data-skey="audioOnly"${s.audioOnly || (this.sel == 0 && clip.audioOnly) ? ' checked' : ''}><label for="vsp_audioonly">Audio Only</label></div>` : '')
                // as VideoStages' stagePanel.ts: Control / Upscale only on a refine stage (it takes the frames of the stage before it);
                // with Custom steps, Start/Stop at step instead of Control
                + (this.isRefine(clip, si) ? `<div class="vsp-f full vsp-hint" style="margin-top:4px">Refinement</div>`
                    + (clip.customSteps ? num('startStep', 'Start at step', 1) + num('stopStep', 'Stop at step (0 = to the end)', 1) : num('control', 'Control', 0.05))
                    + num('upscale', 'Upscale', 0.05)
                    + `<div class="vsp-f"><label>Upscale method</label><select data-stage="${si}" data-skey="upscaleMethod">${this.opts(ups, s.upscaleMethod)}</select></div>`
                    : clip.customSteps ? num('startStep', 'Start at step', 1) + num('stopStep', 'Stop at step (0 = to the end)', 1) : '')
                + `</div>` + this.keyframeStrengthsHtml(clip, s, si) + this.attentionHtml(s, si, num)
                + `<div class="vsp-hint" style="margin-top:6px">LoRAs</div>${loras || '<div class="vsp-hint">none</div>'}`
                + `<button class="vsp-btn small" data-addlora="${si}" style="margin-top:6px">+ Add LoRA</button></div>`;
        }).join('');
        if (doc.clips.length > 1) {
            // owner 2026-12-24: "are we sure it's a good idea not applying that sort of setting to all clips?"
            inner = `<label class="vsp-toggle" title="On: a change of model, steps, CFG, sampler, scheduler or attention here goes to all clips. Turning it on changes nothing by itself."><input type="checkbox" data-same="1"${this.proj.perClip ? '' : ' checked'}> Same for all clips <span class="vsp-soft">(model, steps, CFG, sampler, scheduler, attention)</span></label>` + inner;
        }
        let sum = (clip.stages || []).map((s, si) => `S${si}: ${this.baseName(s.model || '')} · ${s.steps} steps · CFG ${s.cfgScale} · ${(s.loras || []).length} LoRA`).join(' | ');
        return this.fold('stages', `Stages · ${(clip.stages || []).length}`, sum, inner, true, `<button class="vsp-btn small" data-addstage="1">+ Add stage</button>`);
    }

    /** The highest frame a keyframe can sit on (VideoStages' framesForClip; MiniMax: grid 17 from frame 5), or null for other models. */
    keyframeMax(clip) {
        let fps = Math.max(1, Math.round(parseFloat(this.fpsInput()?.value) || 24));
        let intervals = Math.ceil((clip.duration || 1) * fps);
        let minimax = (clip.stages || []).length && clip.stages.every(s => /^MiniMax\//i.test(s.model || ''));
        return minimax ? 5 + Math.ceil(Math.max(0, intervals + 1 - 5) / 17) * 17 : null;
    }

    /** Keyframes, as VideoStages' refPanel.ts: where the picture comes from (a project picture as the upload, or the base / refiner
     * output), the frame it is attached at, counted from the start or the end. */
    keyframesSection(clip) {
        let kfs = clip.keyframes || [];
        let max = this.keyframeMax(clip);
        let sources = [{ v: 'Base', l: 'Base Output' }, { v: 'Refiner', l: 'Refiner Output' }, { v: 'Upload', l: 'Upload (a project picture)' }];
        let inner = kfs.map((k, ki) => {
            let name = k.uploadedImage?.fileName || k.uploadFileName || '';
            let data = k.uploadedImage?.data || '';
            let path = name && this.proj.pictures.find(p => this.baseName(p) == name);
            let img = k.source != 'Upload' ? '' : data.startsWith('data:') ? `<img src="${data}">` : path ? `<img data-pic="${this.esc(path)}" alt="">`
                : `<div class="vsp-thumb vsp-hint" style="width:120px;height:68px;padding:4px">${name ? 'not a project picture' : 'no picture yet'}</div>`;
            return `<div class="vsp-ref">${img}<div style="flex:1"><b>Keyframe ${ki}</b>${name ? ` · <span class="vsp-soft">${this.esc(name)}</span>` : ''}<div class="vsp-grid">`
                + `<div class="vsp-f"><label>Image Source</label><select data-kf="${ki}" data-kfkey="source">${this.opts(sources, k.source)}</select></div>`
                + `<div class="vsp-f"><label>Attach at Frame${max ? ` (1-${max})` : ''}</label><input type="number" min="1"${max ? ` max="${max}"` : ''} step="1" data-kf="${ki}" data-kfkey="frame" value="${k.frame ?? 1}"></div>`
                + `<div class="vsp-f chk"><input type="checkbox" id="vsp_kfend${ki}" data-kf="${ki}" data-kfkey="fromEnd"${k.fromEnd ? ' checked' : ''}><label for="vsp_kfend${ki}">Count from clip end</label></div></div>`
                + (k.source == 'Upload' ? `<button class="vsp-btn small" data-kfpic="${ki}">Pick from project pictures</button>` : '')
                + `</div><span class="vsp-x" data-delkf="${ki}" title="Remove">✕</span></div>`;
        }).join('') || '<div class="vsp-hint">none</div>';
        inner += `<button class="vsp-btn small" data-addkf="pic" style="margin-top:6px">+ Keyframe from project pictures</button> <button class="vsp-btn small" data-addkf="1" style="margin-top:6px">+ Keyframe</button>`;
        let sum = kfs.map(k => `${k.uploadedImage?.fileName || k.source} @ ${k.fromEnd ? 'end-' : ''}${k.frame}`).join(', ');
        return this.fold('kf', `Keyframes · ${kfs.length}`, sum, inner, false);
    }

    /** A keyframe's picture from a project picture: the upload, as VideoStages stores it. */
    async keyframePicture(ki, path, add = false) {
        let data;
        try {
            data = await this.dataFor(path);
        }
        catch (e) {
            this.fail(e.message);
            return;
        }
        let fileName = this.baseName(path);
        this.editDoc(d => {
            let c = d.clips[this.sel];
            c.keyframes = c.keyframes || [];
            if (add) {
                this.addKeyframe(c, { source: 'Upload', uploadFileName: fileName, uploadedImage: { data, fileName }, frame: 1, fromEnd: false });
                return;
            }
            let k = c.keyframes[ki];
            if (k) {
                k.source = 'Upload';
                k.uploadedImage = { data, fileName };
                k.uploadFileName = fileName;
            }
        });
        this.render(true);
    }

    /** VideoStages' appendRefToClip: the keyframe, and a strength of 0.8 for it on every stage. */
    addKeyframe(c, k) {
        k.id = `clip_keyframe_vsp_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
        c.keyframes = c.keyframes || [];
        c.keyframes.push(k);
        for (let s of c.stages || []) {
            s.keyframeStrengths = s.keyframeStrengths || [];
            s.keyframeStrengths.push(0.8);
        }
    }

    /** VideoStages' removeRefAt: the keyframe and its strength on every stage. */
    removeKeyframe(c, ki) {
        c.keyframes.splice(ki, 1);
        for (let s of c.stages || []) {
            if (ki < (s.keyframeStrengths || []).length) {
                s.keyframeStrengths.splice(ki, 1);
            }
        }
    }

    // ---------- video and sound files by path (owner: "Yes, by path"); VideoStages' rules from initVideoPanel.ts, audioPanel.ts,
    // mediaProbe.ts, trimGeometry.ts, renderUtils.ts, clipRelationships.ts ----------

    /** A video or sound file of Swarm's PC as a data URL (cached per path). */
    media(path) {
        if (!this.medias[path]) {
            this.medias[path] = this.request('VSPanelMedia', { path }).then(d => d.data);
            this.medias[path].catch(() => delete this.medias[path]);
        }
        return this.medias[path];
    }

    /** Length (s) and fps of a video or sound file, the way VideoStages probes it (fps from 12 frames' times; null if unknown). */
    probeMedia(data, kind) {
        return new Promise(resolve => {
            let el = document.createElement(kind == 'audio' ? 'audio' : 'video');
            el.muted = true;
            el.preload = 'auto';
            let done = false;
            let finish = r => {
                if (done) {
                    return;
                }
                done = true;
                clearTimeout(timer);
                el.pause();
                el.removeAttribute('src');
                el.load();
                resolve(r);
            };
            // on timeout keep a length already read (VideoStages drops it too); only fps stays unknown
            let timer = setTimeout(() => finish({ duration: isFinite(el.duration) && el.duration > 0 ? el.duration : 0, fps: null }), 8000);
            el.addEventListener('error', () => finish({ duration: 0, fps: null }));
            el.addEventListener('loadedmetadata', () => {
                let duration = isFinite(el.duration) ? el.duration : 0;
                if (!(duration > 0) || kind == 'audio' || !el.requestVideoFrameCallback) {
                    finish({ duration, fps: null });
                    return;
                }
                let times = [];
                let step = (now, meta) => {
                    times.push(meta.mediaTime);
                    if (times.length >= 12 || meta.mediaTime >= duration) {
                        let deltas = times.slice(1).map((t, i) => t - times[i]).filter(d => d > 0.0005).sort((a, b) => a - b);
                        let fps = deltas.length < 4 ? null : Math.round(1 / deltas[Math.floor(deltas.length / 2)]);
                        finish({ duration, fps: fps >= 1 && fps <= 240 ? fps : null });
                        return;
                    }
                    el.requestVideoFrameCallback(step);
                };
                el.requestVideoFrameCallback(step);
                el.play()?.catch(() => finish({ duration, fps: null }));
            });
            el.src = data;
        });
    }

    timelineFps() {
        return Math.max(1, Math.round(parseFloat(this.fpsInput()?.value) || 24));
    }

    /** VideoStages' snapDurationToFps: whole frames, rounded down to a tenth. */
    snapToFps(seconds, fps) {
        if (!isFinite(seconds) || seconds <= 0 || !isFinite(fps) || fps <= 0) {
            return seconds;
        }
        return Math.max(0.1, Math.floor(Math.max(1, Math.ceil(seconds * fps)) / fps * 10) / 10);
    }

    tenth(v) {
        return Math.round(v * 10) / 10;
    }

    /** VideoStages' fromInOut + setInPoint / setOutPoint: a new In or Out point, snapped and kept within the file. */
    trimRange(cur, edge, value, limit, minLength, fps) {
        let inS = cur.startSeconds, outS = this.tenth(cur.startSeconds + cur.lengthSeconds);
        if (edge == 'in') {
            inS = Math.max(0, Math.min(value, outS - minLength));
        }
        else {
            outS = Math.min(limit, Math.max(value, inS + minLength));
        }
        let start = this.tenth(inS);
        let length = fps ? this.snapToFps(this.tenth(outS) - start, fps) : this.tenth(outS) - start;
        let s = Math.min(Math.max(start, 0), Math.max(0, limit - minLength));
        let l = Math.min(Math.max(length, minLength), Math.max(minLength, limit - s));
        return { startSeconds: s, lengthSeconds: l };
    }

    /** VideoStages' applyClipDurationResize: the clip's duration (fps-snapped) and its keyframes kept within it. */
    resizeClip(c, seconds) {
        c.duration = this.snapToFps(Math.max(1, seconds), this.timelineFps());
        this.clampKeyframes(c);
    }

    /** VideoStages' clipOutputsOnlyAudio / incomingAudioOnlyClipIndex: the clip before it that gives only sound, or null. */
    audioOnlyBefore(clips, i) {
        if (i == 1 && clips[0]?.audioOnly) {
            return 0;
        }
        let prev = -1;
        for (let j = 0; j < i; j++) {
            if (!clips[j].skipped) {
                prev = j;
            }
        }
        if (prev < 0) {
            return null;
        }
        let p = clips[prev], stages = p.stages || [];
        let firstSkipped = stages.findIndex(s => s.skipped === true);
        let active = firstSkipped < 0 ? stages.length : firstSkipped;
        let only = p.audioOnly === true || (stages[0]?.audioOnly === true && !stages[0].skipped && active == 1);
        return only ? prev : null;
    }

    /** Source video, as VideoStages' initVideoPanel.ts: a video file (by path) or the previous clip's output, with In / Out. */
    sourceVideoSection(clip, i, doc) {
        let src = clip.initVideo;
        let audioPrev = i > 0 && this.audioOnlyBefore(doc.clips, i) !== null;
        let isPrev = src?.source == 'Previous Clip';
        let inner = '';
        if (i > 0) {
            inner += `<div class="vsp-grid"><div class="vsp-f"><label>Video source</label><select data-src="kind">${this.opts([{ v: 'Upload', l: 'Upload (a file by path)' },
                { v: 'Previous Clip', l: audioPrev ? 'Previous Clip Output (audio only)' : 'Previous Clip Output' }], isPrev ? 'Previous Clip' : 'Upload')}</select></div></div>`;
        }
        inner += `<div class="vsp-hint">${isPrev ? 'Uses the previous clip\'s decoded output as this clip\'s starting footage.' : 'Use an existing video file as this clip instead of generating it.'}</div>`;
        if (!isPrev) {
            let path = src?.fileName ? (this.proj.media[src.fileName] || '') : '';
            inner += `<div class="vsp-grid"><div class="vsp-f full"><label>Video file (full path on Swarm's PC)</label><input type="text" data-src="path" value="${this.esc(path)}" placeholder="${this.esc(src?.fileName || 'F:\\...\\video.mp4')}"></div></div>`;
        }
        if (src) {
            let limit = src.durationSeconds > 0 ? src.durationSeconds : src.startSeconds + src.lengthSeconds;
            inner += `<div class="vsp-hint">${isPrev ? `Previous output: ${(src.durationSeconds || 0).toFixed(1)} s` : `${this.esc(src.fileName || '')} · Detected: ${src.fps > 0 ? src.fps + ' fps' : 'unknown fps'} · ${src.durationSeconds > 0 ? src.durationSeconds.toFixed(1) + ' s' : 'unknown length'}`}</div>`
                + `<div class="vsp-grid"><div class="vsp-f"><label>In (s)</label><input type="number" min="0" max="${limit}" step="0.1" data-src="in" value="${src.startSeconds}"></div>`
                + `<div class="vsp-f"><label>Out (s) - the clip's duration follows</label><input type="number" min="1" max="${limit}" step="0.1" data-src="out" value="${this.tenth(src.startSeconds + src.lengthSeconds)}"></div></div>`
                + `<div class="vsp-hint">${isPrev ? '' : 'This part of the video is the clip as it is, nothing is made again. After a change of In or Out press "Use this video". '}Only with Generate through VideoStages: the first stage refines it using its Control value, later stages refine or upscale it, and a retake regenerates part of it.</div>`
                + `<button class="vsp-btn small" data-src-remove="1" style="margin-top:6px">Remove source video</button>`;
        }
        return this.fold('src', 'Source video', src ? (isPrev ? 'previous clip' : src.fileName || 'set') : 'none', inner, false);
    }

    async changeSourceVideo(key, value) {
        let fps = this.timelineFps();
        if (key == 'kind') {
            this.editDoc(d => {
                let c = d.clips[this.sel], prev = d.clips[this.sel - 1];
                if (value == 'Previous Clip') {
                    if (!prev || this.audioOnlyBefore(d.clips, this.sel) !== null) {
                        this.fail('MoviePanel: the clip before gives only sound - no video to start from.');
                        return;
                    }
                    c.initVideo = { source: 'Previous Clip', data: '', fileName: null, fps, durationSeconds: prev.duration, startSeconds: 0, lengthSeconds: prev.duration };
                    this.resizeClip(c, prev.duration);
                }
                else if (c.initVideo?.source == 'Previous Clip') {
                    c.initVideo = null;
                }
            });
        }
        else if (key == 'path') {
            let path = this.localPath(value.trim());
            if (!path) {
                return;
            }
            let data;
            try {
                data = await this.mediaFor(path);
            }
            catch (e) {
                this.fail(e.message);
                return;
            }
            let probe = await this.probeMedia(data, 'video');
            let fileName = this.baseName(path);
            this.proj.media[fileName] = path;
            this.markDirty();
            this.editDoc(d => {
                let c = d.clips[this.sel];
                c.initVideo = { source: 'Upload', data, fileName, fps: probe.fps ?? 0, durationSeconds: probe.duration, startSeconds: 0, lengthSeconds: probe.duration > 0 ? probe.duration : c.duration };
                this.resizeClip(c, c.initVideo.lengthSeconds);
            });
            await this.redo(this.sel); // at once: there is nothing to make
        }
        else {
            let v = parseFloat(value);
            if (isNaN(v)) {
                this.fail(`MoviePanel: '${value}' is not a number.`);
                return;
            }
            this.editDoc(d => {
                let c = d.clips[this.sel], src = c.initVideo;
                if (!src) {
                    return;
                }
                let limit = src.durationSeconds > 0 ? src.durationSeconds : src.startSeconds + src.lengthSeconds;
                Object.assign(src, this.trimRange(src, key, v, limit, 1, fps));
                this.resizeClip(c, src.lengthSeconds);
            });
        }
        this.render(true);
    }

    /** Audio, as VideoStages' audioPanel.ts: where the clip's sound comes from, reuse, clip length from the sound, a file by path
     * with In / Out. */
    audioSection(clip, i, doc) {
        let fromClip = this.audioOnlyBefore(doc.clips, i);
        let options = fromClip !== null ? [{ v: 'Previous Clip', l: `Clip ${fromClip + 1} audio` }]
            : [{ v: 'Native', l: 'Native' }, { v: 'Upload', l: 'Upload (a file by path)' }, { v: 'ControlNet', l: 'ControlNet' }, ...(i > 0 ? [{ v: 'Previous Clip', l: 'Previous Clip Output' }] : [])];
        let source = fromClip !== null ? 'Previous Clip' : (clip.audioSource || 'Native');
        let canLength = ['Upload', 'Previous Clip', 'ControlNet'].includes(source) || /^AceStepFun/i.test(source);
        let isAce = /^AceStepFun/i.test(source);
        let chk = (key, label, on, disabled, title) => `<div class="vsp-f chk"${title ? ` title="${this.esc(title)}"` : ''}><input type="checkbox" id="vsp_au_${key}" data-au="${key}"${on ? ' checked' : ''}${disabled ? ' disabled' : ''}><label for="vsp_au_${key}">${label}</label></div>`;
        let inner = `<div class="vsp-grid"><div class="vsp-f"><label>Audio Source</label><select data-au="audioSource"${fromClip !== null ? ' disabled' : ''}>${this.opts(options, source)}</select></div>`
            + chk('reuseAudio', 'Reuse Captured Stage Audio', clip.reuseAudio === true, false, 'Capture this clip\'s audio after its second active stage and reuse it from the third active stage on. Needs at least three active stages.')
            + chk('clipLengthFromAudio', 'Clip Length from Audio', clip.clipLengthFromAudio === true, !canLength, 'The clip\'s duration follows its audio. Only for sources with a known length.')
            + chk('saveAudioTrack', 'Save audio separately', clip.saveAudioTrack === true && isAce, !isAce, 'Only for generated (AceStep) audio.') + `</div>`;
        if (clip.clipLengthFromControlNet) {
            inner += `<div class="vsp-hint">Control-signal-derived clip duration is active. <button class="vsp-btn small" data-au-nocontrol="1">Remove control-signal-derived duration</button></div>`;
        }
        if (source == 'Upload') {
            let a = clip.uploadedAudio;
            let path = a?.fileName ? (this.proj.media[a.fileName] || '') : '';
            let limit = clip.uploadedAudioDurationSeconds || 0;
            let shown = clip.uploadedAudioLengthSeconds > 0 ? { startSeconds: clip.uploadedAudioStartSeconds, lengthSeconds: clip.uploadedAudioLengthSeconds } : { startSeconds: 0, lengthSeconds: limit };
            inner += `<div class="vsp-grid"><div class="vsp-f full"><label>Audio file (full path on Swarm's PC)</label><input type="text" data-au="path" value="${this.esc(path)}" placeholder="${this.esc(a?.fileName || 'F:\\...\\sound.mp3')}"></div></div>`;
            if (a) {
                inner += `<div class="vsp-hint">${this.esc(a.fileName || '')} · ${limit > 0 ? limit.toFixed(1) + ' s' : 'unknown length'}</div>`;
                if (limit > 0) {
                    inner += `<div class="vsp-grid"><div class="vsp-f"><label>In (s)</label><input type="number" min="0" max="${limit}" step="0.1" data-au="in" value="${shown.startSeconds}"></div>`
                        + `<div class="vsp-f"><label>Out (s)</label><input type="number" min="0.1" max="${limit}" step="0.1" data-au="out" value="${this.tenth(shown.startSeconds + shown.lengthSeconds)}"></div></div>`;
                }
                inner += `<button class="vsp-btn small" data-au-remove="1" style="margin-top:6px">Remove audio file</button>`;
            }
        }
        return this.fold('audio', 'Audio', `${source}${clip.uploadedAudio ? ' · ' + (clip.uploadedAudio.fileName || 'file') : ''}`, inner, false);
    }

    /** VideoStages' commitAudio: after every audio change the dependent values are tidied the same way. */
    tidyAudio(c) {
        let s = c.audioSource;
        let canLength = ['Upload', 'Previous Clip', 'ControlNet'].includes(s) || /^AceStepFun/i.test(s);
        c.clipLengthFromAudio = canLength && c.clipLengthFromAudio;
        if (c.clipLengthFromAudio) {
            c.clipLengthFromControlNet = false;
        }
        c.saveAudioTrack = /^AceStepFun/i.test(s) && c.saveAudioTrack;
        c.uploadedAudio = s == 'Upload' ? c.uploadedAudio : null;
        if (s != 'Upload') {
            c.uploadedAudioDurationSeconds = 0;
            c.uploadedAudioStartSeconds = 0;
            c.uploadedAudioLengthSeconds = 0;
        }
    }

    async changeAudio(key, t) {
        if (key == 'path') {
            let path = this.localPath(t.value.trim());
            if (!path) {
                return;
            }
            let data;
            try {
                data = await this.mediaFor(path);
            }
            catch (e) {
                this.fail(e.message);
                return;
            }
            let fileName = this.baseName(path);
            this.proj.media[fileName] = path;
            this.markDirty();
            let probe = await this.probeMedia(data, 'audio');
            this.editDoc(d => {
                let c = d.clips[this.sel];
                c.uploadedAudio = { data, fileName };
                c.uploadedAudioDurationSeconds = this.tenth(probe.duration || 0);
                c.uploadedAudioStartSeconds = 0;
                c.uploadedAudioLengthSeconds = 0;
                this.tidyAudio(c);
            });
        }
        else if (key == 'in' || key == 'out') {
            let v = parseFloat(t.value);
            if (isNaN(v)) {
                this.fail(`MoviePanel: '${t.value}' is not a number.`);
                return;
            }
            this.editDoc(d => {
                let c = d.clips[this.sel], limit = c.uploadedAudioDurationSeconds;
                let cur = c.uploadedAudioLengthSeconds > 0 ? { startSeconds: c.uploadedAudioStartSeconds, lengthSeconds: c.uploadedAudioLengthSeconds } : { startSeconds: 0, lengthSeconds: limit };
                let next = this.trimRange(cur, key, v, limit, 0.1, 0);
                let whole = next.startSeconds <= 0 && next.lengthSeconds >= limit;
                c.uploadedAudioStartSeconds = whole ? 0 : next.startSeconds;
                c.uploadedAudioLengthSeconds = whole ? 0 : next.lengthSeconds;
                this.tidyAudio(c);
            });
        }
        else {
            this.editDoc(d => {
                let c = d.clips[this.sel];
                c[key] = t.type == 'checkbox' ? t.checked : t.value;
                this.tidyAudio(c);
            });
        }
        this.render(true);
    }

    /** A stage's Keyframe Strengths, as VideoStages' referenceGuideSection.ts (0-1, one per keyframe). */
    keyframeStrengthsHtml(clip, s, si) {
        let kfs = clip.keyframes || [];
        if (!kfs.length) {
            return '';
        }
        return `<div class="vsp-hint" style="margin-top:6px">Keyframe Strengths</div><div class="vsp-grid">`
            + kfs.map((k, ki) => `<div class="vsp-f"><label>Keyframe ${ki}</label><input type="number" min="0" max="1" step="0.1" data-kfs="${si}:${ki}" value="${(s.keyframeStrengths || [])[ki] ?? 1}"></div>`).join('') + `</div>`;
    }

    /** A stage's Attention, as VideoStages' attentionSection.ts: attention backend and sparse attention, each with its own on/off
     * switch (the lists are Swarm's own), and the attention window. */
    attentionHtml(s, si, num) {
        let one = (label, key, paramId) => {
            let values = this.selectOptions(`input_${paramId}`);
            let current = s[key] ?? values[0]?.v ?? '';
            return `<div class="vsp-f"><label><input type="checkbox" data-stage="${si}" data-skey="${key}Enabled"${s[key + 'Enabled'] === true ? ' checked' : ''}${values.length ? '' : ' disabled'}> ${label}</label>`
                + `<select data-stage="${si}" data-skey="${key}"${s[key + 'Enabled'] === true ? '' : ' class="vsp-off"'}>${this.opts(values, current)}</select></div>`;
        };
        return `<div class="vsp-hint" style="margin-top:6px">Attention</div><div class="vsp-grid">`
            + one('Model attention backend', 'modelAttentionBackend', 'modelattentionbackend')
            + one('Use sparse attention', 'useSparseAttention', 'usesparseattention')
            + num('h3AttentionWindowSeconds', 'Attention window (s)', 0.5) + `</div>`;
    }

    refsSection(clip, i, doc) {
        let refs = clip.references || [];
        let inner = refs.map((r, ri) => {
            // VideoStages swaps the picture data for its own handle ('vst-browser-media:...') that only it can resolve - then the
            // picture is shown from the project picture of the same file name
            let data = r.uploadedMedia?.data || '';
            let path = r.uploadedMedia?.fileName && this.proj.pictures.find(p => this.baseName(p) == r.uploadedMedia.fileName);
            let img = r.kind != 'image' ? `<div class="vsp-thumb" style="width:120px;height:68px"></div>`
                : data.startsWith('data:') ? `<img src="${data}">`
                : path ? `<img data-pic="${this.esc(path)}" alt="">`
                : `<div class="vsp-thumb vsp-hint" style="width:120px;height:68px;padding:4px">${r.uploadedMedia?.fileName ? 'not a project picture' : 'no picture'}</div>`;
            return `<div class="vsp-ref">${img}<div><b>&lt;${r.kind == 'image' ? 'Picture' : r.kind == 'video' ? 'Video' : 'Audio'} ${ri + 1}&gt;</b> · ${this.esc(r.source)}`
                + `<div class="vsp-soft">${this.esc(r.uploadedMedia?.fileName || '')}</div></div><span class="vsp-x" data-delref="${ri}" title="Remove">✕</span></div>`;
        }).join('') || '<div class="vsp-hint">none</div>';
        inner += `<button class="vsp-btn small" data-pickpic="1" style="margin-top:6px">Pick from project pictures</button>`;
        if (i > 0) {
            let any = this.missingPictures(doc.clips, i).length > 0;
            inner += ` <button class="vsp-btn small" data-copypics="1" style="margin-top:6px"${any ? '' : ' disabled'} title="${any ? `Adds the pictures of Clip ${i}` : `Clip ${i} has no picture that is missing here`}">Copy from Clip ${i}</button>`;
            let last = this.picked(doc.clips[i - 1].id);
            inner += ` <button class="vsp-btn small" data-lastframe="1" style="margin-top:6px"${last ? '' : ' disabled'} title="${last ? `Adds the last frame of Clip ${i}'s ${this.shortName(last.version)} ✓ as one more picture: what the clip before ended on` : `Clip ${i} has no finished version with the ✓`}">Last frame of Clip ${i}</button>`;
        }
        return this.fold('refs', `References · ${refs.length}`, refs.map(r => r.uploadedMedia?.fileName || r.source).join(', '), inner);
    }

    /** Sections the panel shows folded, with what is set; editing them is in VideoStages' own tab until the panel's next step. */
    otherSections(clip, i, doc) {
        let promptText = this.promptInput()?.value || '';
        let windows = this.splitPrompt(promptText).segs.filter(s => s.kind == 'videoclip' && s.idx == i && s.win !== null).length;
        let item = (id, name, sum) => this.fold(id, name, sum, `<div class="vsp-hint">Editing ${name} comes with the panel's next step - until then in VideoStages' own tab.</div>`
            + `<button class="vsp-btn small" data-vstab="1" style="margin-top:6px">Open VideoStages' tab</button>`, false, '', true);
        return this.keyframesSection(clip)
            + this.sourceVideoSection(clip, i, doc)
            + this.audioSection(clip, i, doc)
            + item('retake', 'Retake', clip.retake ? `${clip.retake.startSeconds}-${clip.retake.startSeconds + clip.retake.lengthSeconds} s` : 'none')
            + item('relay', 'Relay prompts', `${windows} set`)
            + item('iclora', 'IC-LoRAs', `${(clip.icLoras || []).length} set`)
            + item('refmods', 'RefMods', `${(clip.h3RefMods || []).length} set`);
    }

    globalSections(doc) {
        let item = (id, name, sum) => this.fold(id, name, sum, `<div class="vsp-hint">Editing ${name} comes with the panel's next step - until then in VideoStages' own tab.</div>`
            + `<button class="vsp-btn small" data-vstab="1" style="margin-top:6px">Open VideoStages' tab</button>`, false, '', true);
        return item('voices', 'Voices', `${(doc.voices || []).length} set`)
            + this.outputSection(doc)
            + item('vsset', 'VideoStages settings', '');
    }

    /** Output size and FPS for the whole video, as VideoStages' settings panel: Aspect Ratio (Swarm's image size, a ratio with a
     * side length, or a custom width and height), Dimension Snap, FPS (that is Swarm's own Video FPS). */
    outputSection(doc) {
        let core = this.coreDims();
        let multiple = this.snapMultiple();
        let explicit = doc.width >= 32 && doc.height >= 32;
        let mode = this.outMode ?? (!explicit ? 'inherit' : (this.matchAspect(doc.width, doc.height, multiple) ?? 'custom'));
        let snap = this.dimSnap();
        let fpsIn = this.fpsInput();
        let fps = Math.max(1, Math.round(parseFloat(fpsIn?.value) || 24));
        let ratioOpts = [{ v: 'inherit', l: `Use image resolution (${core.width}×${core.height})` }, ...this.ASPECTS.map(a => ({ v: a.id, l: a.label })), { v: 'custom', l: 'Custom' }];
        let inner = `<div class="vsp-grid"><div class="vsp-f"><label>Aspect Ratio</label><select data-out="ratio">${this.opts(ratioOpts, mode)}</select></div>`
            + `<div class="vsp-f"><label>Dimension Snap</label><select data-out="snap">${this.opts([{ v: 'disabled', l: 'Disabled' }, { v: '32', l: 'Multiples of 32' }, { v: '64', l: 'Multiples of 64' }], `${snap}`)}</select></div>`;
        let size;
        if (mode == 'custom') {
            size = { width: doc.width || core.width, height: doc.height || core.height };
            inner += `<div class="vsp-f"><label>Width</label><input type="number" min="32" max="4096" step="32" data-out="width" value="${size.width}"></div>`
                + `<div class="vsp-f"><label>Height</label><input type="number" min="32" max="4096" step="32" data-out="height" value="${size.height}"></div>`;
        }
        else if (mode != 'inherit') {
            let side = explicit ? this.sideFor(mode, doc.width, doc.height) : Math.min(4096, Math.max(32, core.side ?? this.sideFor(core.ratio, core.width, core.height)));
            size = explicit ? { width: doc.width, height: doc.height } : this.snapDims(...Object.values(this.dimsFor(mode, side)), multiple);
            inner += `<div class="vsp-f"><label>Side Length <span class="vsp-soft">${size.width} × ${size.height}</span></label><input type="number" min="32" max="4096" step="32" data-out="side" value="${side}"></div>`;
        }
        else {
            size = core;
        }
        inner += `<div class="vsp-f"><label>FPS</label><input type="number" min="1" max="120" step="1" data-out="fps" value="${fps}"${fpsIn ? '' : ' disabled title="no Video FPS parameter in Swarm"'}></div></div>`
            + `<div class="vsp-hint" style="margin-top:4px">FPS is Swarm's own Video FPS - changing it here changes it there.</div>`;
        let label = mode == 'inherit' ? 'image resolution' : mode == 'custom' ? 'custom' : mode;
        return this.fold('output', 'Output settings', `${label} · ${size.width}×${size.height} · ${fps} fps`, inner, false);
    }

    /** A change in the Output settings: written as VideoStages writes it (width/height in its data only when not following Swarm). */
    changeOutput(key, value) {
        let core = this.coreDims();
        let multiple = this.snapMultiple();
        if (key == 'fps') {
            let n = Math.min(120, Math.max(1, Math.round(parseFloat(value))));
            let input = this.fpsInput();
            if (!input || isNaN(n)) {
                this.fail(isNaN(n) ? `MoviePanel: '${value}' is not a number.` : 'MoviePanel: Swarm has no Video FPS parameter to set.');
                return;
            }
            input.value = `${n}`;
            triggerChangeFor(input);
            this.render(true);
            return;
        }
        if (key == 'snap') {
            this.setDimSnap(value == '32' ? 32 : value == '64' ? 64 : 'disabled');
            this.render(true);
            return;
        }
        let doc = this.readDoc();
        let explicit = doc.width >= 32 && doc.height >= 32;
        let cur = explicit ? { width: doc.width, height: doc.height } : { width: core.width, height: core.height };
        let set = dims => this.editDoc(d => { d.width = dims.width; d.height = dims.height; });
        if (key == 'ratio') {
            this.outMode = value;
            if (value == 'inherit') {
                this.editDoc(d => { delete d.width; delete d.height; });
            }
            else if (value == 'custom') {
                set(this.snapDims(cur.width, cur.height, multiple));
            }
            else {
                let side = core.side ?? this.sideFor(core.ratio, core.width, core.height);
                let raw = this.dimsFor(value, side) || cur;
                set(this.snapDims(raw.width, raw.height, multiple));
            }
        }
        else {
            let n = Math.round(parseFloat(value));
            if (isNaN(n)) {
                this.fail(`MoviePanel: '${value}' is not a number.`);
                return;
            }
            n = Math.min(4096, Math.max(32, n));
            if (key == 'side') {
                let mode = this.outMode ?? this.matchAspect(cur.width, cur.height, multiple);
                let raw = this.dimsFor(mode, n);
                if (!raw) {
                    this.fail('MoviePanel: pick an Aspect Ratio first.');
                    return;
                }
                set(this.snapDims(raw.width, raw.height, multiple));
            }
            else {
                set(this.snapDims(key == 'width' ? n : cur.width, key == 'height' ? n : cur.height, multiple));
            }
        }
        this.render(true);
    }

    /** Draws the panel. A redraw caused from outside waits while a panel field has the focus (typing is not cut off); a redraw after
     * the panel's own change (force) happens at once and puts the focus back on the same field. */
    render(force = false) {
        if (!this.isOpen()) {
            return;
        }
        if (this.pressed) {
            this.heldRender = { force: force || !!this.heldRender?.force };
            return;
        }
        this.heldRender = null;
        let active = document.activeElement;
        let focusKey = null, caret = null;
        let pop = this.root.querySelector('.vsp-pop');
        let inPop = pop?.contains(active) && active.matches('input, textarea, select') ? active : null;
        if (active && this.root.contains(active) && active.matches('input, textarea, select')) {
            if (!force) {
                this.renderPending = true;
                return;
            }
            focusKey = inPop ? null : [...active.attributes].filter(a => a.name.startsWith('data-') || a.name == 'id').map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
            if (active.matches('textarea, input[type=text]')) {
                caret = [active.selectionStart, active.selectionEnd, active.scrollTop];
            }
        }
        this.renderPending = false;
        let doc;
        try {
            doc = this.readDoc();
        }
        catch (e) {
            this.page.innerHTML = `<div class="vsp-head"><span class="vsp-title">MoviePanel</span><span class="vsp-warn">VideoStages' data could not be read: ${this.esc(e.message)}</span><span class="vsp-spacer"></span><button class="vsp-btn" data-close="1">Close (Esc)</button></div>`;
            this.wire();
            return;
        }
        this.syncJoinLines(doc);
        try {
            this.syncFields(doc);
        }
        catch (e) {
            this.fail(`MoviePanel: the prompt text could not be read back into the fields: ${e.message}`);
        }
        this.syncTakes(doc);
        this.keepBoxHeights();
        let scroll = [...this.root.querySelectorAll('.vsp-col')].map(c => c.scrollTop);
        this.sel = Math.max(0, Math.min(this.sel, doc.clips.length - 1));
        let clip = doc.clips[this.sel];
        let toggle = document.getElementById('input_group_content_videostages_toggle');
        let next = this.nextTemplate || (doc.clips.length ? 'next_clip' : 'first_clip');
        // clips joined by continue stand in one frame, always (owner 2026-12-25: "maybe put a border around them", "Always"): they are one
        // block, in the film and when a card is dragged. The join row above a block's first clip, how the block begins, stays outside.
        let clips = '';
        for (let i = 0; i < doc.clips.length; i++) {
            let [first, last] = this.chainOf(i, doc);
            clips += (i ? this.joinRow(doc.clips[i - 1], i - 1) : '') + (last > first ? '<div class="vsp-chain" title="Joined by continue: these clips are one block">' : '')
                + doc.clips.slice(first, last + 1).map((c, k) => (k ? this.joinRow(doc.clips[first + k - 1], first + k - 1) : '') + this.clipCard(c, first + k, doc)).join('') + (last > first ? '</div>' : '');
            i = last;
        }
        let left = this.cols.left || 330, mid = this.cols.mid || 640;
        this.page.innerHTML = `<div class="vsp-head"><span class="vsp-title">MoviePanel</span>`
            + (toggle ? `<label class="vsp-toggle"><input type="checkbox" data-enable="1"${toggle.checked ? ' checked' : ''}> VideoStages enabled</label><span class="vsp-sep"></span>` : '')
            + `<button class="vsp-btn" data-act="new">New</button><button class="vsp-btn" data-act="open">Open…</button><button class="vsp-btn" data-act="save">Save</button><button class="vsp-btn" data-act="saveas">Save as…</button><button class="vsp-btn" data-act="workflow" title="Saves the project as a ComfyUI workflow with locked joins (node pack ComfyUI-H3-TimelineLongVideos) into the Comfy tab's Workflows bar">Save as Comfy workflow</button>`
            + `<span class="vsp-soft vsp-projname">${this.projLabel()}</span><span class="vsp-sep"></span><span class="vsp-soft">${this.esc(this.outputSeconds(doc))}</span>`
            + `<span class="vsp-spacer"></span>${this.differHtml(doc)}<button class="vsp-btn big" data-act="makeenabled" title="Makes one new version of every clip that is switched to Enabled in the list on the left, in the film's order; a clip that continues goes on from the new version of the clip before">Make enabled clips</button><button class="vsp-btn big" data-act="makemissing" title="Makes the clips that have no version yet or are outdated">Make missing clips</button><label class="vsp-toggle" title="On: the film is saved without a sound track, and the panel's players are silent. The clips keep their sound, so turning it off again needs no new clips."><input type="checkbox" data-nosound="1"${this.proj.noSound ? ' checked' : ''}> No sound</label><button class="vsp-btn big" data-act="playfilm" title="Plays the film from the ticked versions: joined exactly as Make film joins it, but not saved to Swarm's output. No clip is made; the first time it takes as long as the joining does.">▶ Play film</button><button class="vsp-btn em big" data-act="makefilm" title="Joins the ticked versions to the film; missing and outdated clips are made first">Make film</button>${this.doneFilm?.proj === this.proj ? '<button class="vsp-btn em big" data-act="donefilm" title="Shows the film that Make film has just saved in the full view of Swarm itself, with the buttons your Swarm shows under it (Star among them)">▶ Finished film</button>' : ''}<button class="vsp-btn big" data-act="ownfilm" title="Makes the film with the Toolbox's own H3 nodes: a 'continue' really goes on from the clip before. VideoStages is not used.">${this.hasVs() ? 'Generate without VS' : 'Generate'}</button>${this.hasVs() ? '<button class="vsp-btn em big" data-act="generate">Generate</button>' : ''}<button class="vsp-btn" data-close="1">Close (Esc / F8)</button></div>`
            + `<div data-filmspot="1"></div>`
            + `<div class="vsp-cols"><div class="vsp-col" style="width:${left}px;flex:none"><h3 class="vsp-colhead">Clips</h3>${clips || '<div class="vsp-hint">no clips</div>'}`
            + `<div class="vsp-addrow"><select data-nexttmpl="1">${this.opts(this.TEMPLATES, next)}</select><button class="vsp-btn" data-act="addclip">+ Add clip</button>${doc.clips.length ? `<button class="vsp-btn" data-act="insertclip" title="A new clip right behind Clip ${this.sel + 1}, from the template chosen here, with Clip ${this.sel + 1}'s length, settings and LoRAs and no picture. It begins with a cut. To move a clip, drag its card.">+ Insert after Clip ${this.sel + 1}</button>` : ''}${doc.clips.length ? `<button class="vsp-btn" data-act="addcontinue" title="A new clip that goes on from Clip ${doc.clips.length}, with everything of it: prompt, length, settings, LoRAs and picture. The join is set to continue.">+ Continue</button>` : ''}</div>`
            + `<h3 class="vsp-colhead" style="margin-top:18px">Project pictures</h3><div class="vsp-pics">${this.picsHtml()}</div>`
            + `<button class="vsp-btn small" data-act="picbox" style="margin-top:6px" title="Pick pictures from the Pic box">Pic box…</button> <button class="vsp-btn small" data-act="addpics" style="margin-top:6px" title="Add pictures by their paths">Add…</button><div class="vsp-paste"><textarea rows="3" placeholder="Picture paths, one per line"></textarea><button class="vsp-btn small" data-act="addpaths">Add these</button></div></div>`
            + `<div class="vsp-grip" data-grip="left"></div>`
            + `<div class="vsp-col" style="width:${mid}px;flex:none">` + (clip ? `<h3 class="vsp-colhead">Clip ${this.sel + 1}</h3>${this.takesRow(clip, this.sel, doc)}<div class="vsp-own">${this.promptSection(clip, this.sel)}</div>${this.speakersSection()}${this.joinSection(clip, this.sel, doc)}` : '<div class="vsp-hint">Add a clip to start.</div>') + `</div>`
            + `<div class="vsp-grip" data-grip="mid"></div>`
            + `<div class="vsp-right"><div class="vsp-col" style="flex:1">` + (clip ? `<h3 class="vsp-colhead">Clip ${this.sel + 1} settings</h3><div class="vsp-own">${this.clipSettings(clip, this.sel)}${this.stagesSection(clip, doc)}${this.refsSection(clip, this.sel, doc)}${this.otherSections(clip, this.sel, doc)}</div>` : '')
            + `<h3 class="vsp-colhead" style="margin-top:16px">For all clips</h3>${this.globalSections(doc)}</div></div></div>`;
        if (this.big && this.big.proj !== this.proj) {
            this.closeBig(); // another project was opened
        }
        this.big?.mark?.();
        this.showLive();
        this.showFilmState();
        this.wire();
        this.markFields(doc);
        this.root.querySelectorAll('.vsp-col').forEach((c, i) => c.scrollTop = scroll[i] || 0); // after wire(): the boxes have their heights now
        // a question or picker that is open stays open: the redraw after a changed field wiped New's "Save the changes?" and New did nothing
        if (pop && pop.dataset.at == `${this.sel}/${doc.clips.length}`) {
            this.root.appendChild(pop);
            inPop?.focus();
        }
        if (focusKey) {
            let field = this.root.querySelector(focusKey);
            field?.focus();
            if (field && caret) {
                field.setSelectionRange(caret[0], caret[1]);
                field.scrollTop = caret[2];
            }
        }
    }

    /** The mouse button is up again: a redraw held back during the press happens now, after the click itself. An open select
     * keeps it waiting until it is changed or left. */
    release() {
        if (!this.pressed) {
            return;
        }
        this.pressed = false;
        setTimeout(() => {
            let held = this.heldRender;
            if (!held || this.pressed) {
                return;
            }
            this.heldRender = null;
            let inSelect = document.activeElement?.tagName == 'SELECT' && this.root.contains(document.activeElement);
            this.render(held.force && !inSelect);
        }, 0);
    }

    /** Keeps every text box's height (per clip) before the panel is drawn again - the ResizeObserver alone can miss a resize. */
    keepBoxHeights() {
        let changed = false;
        this.root.querySelectorAll('textarea[data-box]').forEach(box => {
            if (box.offsetHeight > 0 && box.offsetHeight != box.grownTo && this.boxh[box.dataset.box] != box.offsetHeight) {
                this.boxh[box.dataset.box] = box.offsetHeight;
                changed = true;
            }
        });
        if (changed) {
            this.saveJson('vsp_boxh', this.boxh);
        }
    }

    /** The clip prompt box grows with its text (owner 2026-12-23: "the prompt box should autoexpand as it gets filled up"). The height it
     * was dragged to stays its smallest one; a height it grew to is not kept as a dragged one, so it shrinks again with the text. */
    growPrompt() {
        this.root.querySelectorAll('textarea[data-box$=":final"], textarea[data-raw]').forEach(box => {
            if (!box.offsetHeight) {
                return; // folded: done when it is opened
            }
            let col = box.closest('.vsp-col'), top = col?.scrollTop, kept = this.boxh[box.dataset.box];
            box.style.height = kept ? `${kept}px` : '';
            box.grownTo = null;
            if (box.scrollHeight > box.clientHeight) {
                box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
                box.grownTo = box.offsetHeight;
            }
            if (col) {
                col.scrollTop = top;
            }
        });
    }

    // ---------- events ----------

    wire() {
        let root = this.root;
        root.querySelectorAll('[data-pic]').forEach(img => this.image(img.dataset.pic).then(src => img.src = src, e => img.alt = e.message));
        // the chosen part of a start picture: the whole picture behind an opening of the part's shape
        root.querySelectorAll('[data-part]').forEach(img => img.addEventListener('load', () => {
            let [x, y, w, h] = img.dataset.part.split(' ').map(Number);
            Object.assign(img.style, { width: `${img.naturalWidth / w * 100}%`, height: `${img.naturalHeight / h * 100}%`, left: `${-x / w * 100}%`, top: `${-y / h * 100}%` });
        }));
        root.querySelectorAll('textarea[data-box]').forEach(box => {
            let h = this.boxh[box.dataset.box];
            if (h) {
                box.style.height = `${h}px`;
            }
            new ResizeObserver(() => {
                if (box.isConnected && box.offsetHeight > 0 && box.offsetHeight != box.grownTo && this.boxh[box.dataset.box] != box.offsetHeight) {
                    this.boxh[box.dataset.box] = box.offsetHeight;
                    this.saveJson('vsp_boxh', this.boxh);
                }
            }).observe(box);
        });
        this.growPrompt();
        root.querySelectorAll('.vsp-grip').forEach(grip => grip.addEventListener('mousedown', e => this.startDrag(e, grip)));
        root.querySelectorAll('.vsp-clip[data-clip]').forEach(card => card.addEventListener('mousedown', e => this.cardDown(e, card)));
    }

    /** The viewer is a lightbox over the whole panel (owner 2026-12-25: "REALLY tedious to go through on the right, especially since they only
     * close on clicking a tiny X that is in the wilderlands / lightbox instead"; "it srill has a fucking close button - THAT WAS THE ORIGINAL
     * COMPLAINT"): there is no close button. A click closes it: anywhere on a picture or beside it, and beside a video (a click on the video
     * is the player's own); Esc too. A video is shown in its own pixels, never made bigger or smaller ("only ... if it is in original res, not resized up OR
     * down"); one that is bigger than the window is scrolled. */
    lightbox(el) {
        el.addEventListener('click', e => {
            if (e.target.matches('.vsp-big, .bm, .bv, .bh, .bh span, .vsp-film, .vsp-film span') || e.target.matches('.bv img') && !this.big?.dragged) {
                this.closeBig();
            }
        });
        el.querySelectorAll('video').forEach(video => {
            let size = () => video.videoWidth && (video.style.width = `${video.videoWidth / window.devicePixelRatio}px`);
            video.addEventListener('loadedmetadata', size);
            window.addEventListener('resize', () => this.big?.el === el && size()); // the browser's zoom changes its pixel size
        });
        this.root.appendChild(el);
        // Not the browser's full screen: owner, "a lightbox as i understand is a floating windows with transparencies - LIKE THE ONE IN
        // FUCKING SWARM". The picture floats over the panel, which shows through the grey around it, as in Swarm's own full view.
    }

    /** The picture to the left (-1) or right (1) of the one in the lightbox, among the pictures it was clicked in. */
    stepBig(by) {
        let big = this.big;
        if (!big?.list || big.list.length < 2) {
            return false;
        }
        let at = (big.at + by + big.list.length) % big.list.length, path = big.list[at];
        this.image(path).then(src => this.big === big && big.show(src, this.baseName(path), at), e => this.fail(`MoviePanel: ${e.message}`));
        return true;
    }

    /** The clicked picture large, fitted into the window (owner 2026-12-23: "is enlarging the pic possible THERE? to get some detail for the
     * prompt?"). Wheel zooms at the mouse, dragging the picture moves it; arrows or the left/right keys go through the pictures of list. */
    showBig(src, name, list = null, at = 0) {
        this.closeBig();
        let el = document.createElement('div');
        el.className = 'vsp-big';
        let many = list && list.length > 1;
el.innerHTML = `<div class="bv"><img alt="" draggable="false"></div>`;
        let view = el.querySelector('.bv'), img = el.querySelector('img');
        let big = this.big = { el, proj: this.proj, list: many ? list : null, at };

        let scale = 0, x = 0, y = 0; // scale 0 = not zoomed: fitted into the view
        let fit = () => 0.94 * Math.min(view.clientWidth / img.naturalWidth, view.clientHeight / img.naturalHeight); // floats: the panel shows around it
        let place = () => {
            if (!img.naturalWidth || !view.clientWidth) {
                return;
            }
            let s = scale || fit(), w = img.naturalWidth * s, h = img.naturalHeight * s;
            // never dragged out of sight; centred in a direction where it is smaller than the view
            let hold = (pos, size, room) => size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, pos));
            x = hold(x, w, view.clientWidth);
            y = hold(y, h, view.clientHeight);
            Object.assign(img.style, { width: `${w}px`, height: `${h}px`, left: `${x}px`, top: `${y}px` });
        };
        view.addEventListener('wheel', e => {
            e.preventDefault();
            if (!img.naturalWidth) {
                return;
            }
            let min = fit(), was = scale || min;
            let now = Math.min(Math.max(8, min), Math.max(min, was * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
            let r = view.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
            x = mx - (mx - x) * now / was;
            y = my - (my - y) * now / was;
            scale = now <= min ? 0 : now;
            place();
        }, { passive: false });
        el.addEventListener('mousedown', e => {
            e.preventDefault(); // the cursor stays in the prompt field
            if (e.button != 0 || e.target != img) {
                return;
            }
            let fromX = e.clientX - x, fromY = e.clientY - y, downX = e.clientX, downY = e.clientY;
            big.dragged = false; // a click on the picture closes it, a drag only moves it
            let move = ev => {
                big.dragged = big.dragged || Math.abs(ev.clientX - downX) + Math.abs(ev.clientY - downY) > 4;
                x = ev.clientX - fromX;
                y = ev.clientY - fromY;
                place();
            };
            let up = () => {
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
            };
            document.addEventListener('mousemove', move);
            document.addEventListener('mouseup', up);
        });
        img.addEventListener('load', place);
        new ResizeObserver(place).observe(view);
        big.show = (source, title, index) => {
            scale = x = y = 0;
            big.at = index;
            img.src = source;
        };
        big.show(src, name, at);
        this.lightbox(el);
    }

    closeBig() {
        this.big?.el.querySelectorAll('video').forEach(v => v.pause());
        this.big?.urls?.forEach(u => URL.revokeObjectURL(u));
        let el = this.big?.el;
        this.big = null;
        if (el && document.fullscreenElement === el) {
            document.exitFullscreen().catch(() => {});
        }
        el?.remove();
    }

    startDrag(e, grip) {
        e.preventDefault();
        let col = grip.previousElementSibling;
        let startX = e.clientX, startW = col.offsetWidth;
        grip.classList.add('drag');
        let move = ev => col.style.width = `${Math.max(180, startW + ev.clientX - startX)}px`;
        let up = () => {
            document.removeEventListener('mousemove', move);
            document.removeEventListener('mouseup', up);
            grip.classList.remove('drag');
            this.cols[grip.dataset.grip] = col.offsetWidth;
            this.saveJson('vsp_cols', this.cols);
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
    }

    onClick(e) {
        let t = e.target;
        // a section folds on its arrow alone (owner 2026-12-25: "i keep collapsing sections by clicking in the HUGE fulll
        // width top line / arrow only")
        let arrow = t.closest('.vsp-fold > .fh > .arrow');
        if (arrow) {
            let fh = arrow.parentElement, fold = fh.parentElement;
            let open = fold.classList.toggle('closed') == false;
            this.folds[fold.dataset.fold] = open;
            fh.querySelector('.arrow').textContent = open ? '▾' : '▸';
            this.saveJson('vsp_folds', this.folds);
            this.growPrompt();
            return;
        }
        if (t.closest('[data-close]')) {
            this.close();
            return;
        }
        let hit = (name, fn) => {
            let x = t.closest(`[data-${name}]`);
            if (x) {
                fn(x.dataset[name]);
            }
            return !!x;
        };
        if (hit('approve', id => this.toggleApproved(id)) || hit('enclip', id => this.toggleEnabled(id)) || hit('seedlock', id => this.lockSeed(id)) || hit('seedroll', id => this.rollSeed(id)) || hit('redo', i => this.redo(parseInt(i))) || hit('deldraft', id => this.deleteDraft(id)) || hit('delversion', name => this.deleteChip(name)) || hit('playversion', name => this.playChip(name)) || hit('resound', name => this.resound(name)) || hit('take', take => this.clickTake(take)) || hit('pencil', () => this.pencil()) || hit('cropstart', () => this.chooseCrop()) || hit('livestop', () => this.liveStop(t.closest('[data-livestop]')))) {
            return;
        }
        if (t.matches('.vsp-pic img, .vsp-ref img')) {
            if (t.naturalWidth) { // else it could not be read, and the reason stands in its place
                // the pictures beside it, to go through: the project's, or this clip's
                let list = [...t.closest('.vsp-pics, .vsp-own')?.querySelectorAll('.vsp-pic img[data-pic], .vsp-ref img[data-pic]') || []].filter(x => x.naturalWidth).map(x => x.dataset.pic);
                let at = list.indexOf(t.dataset.pic);
                this.showBig(t.src, t.dataset.pic ? this.baseName(t.dataset.pic) : '', at < 0 ? null : list, Math.max(0, at));
            }
            return;
        }
        if (this.dragged) {
            return; // the end of dragging a clip's card
        }
        let del = t.closest('[data-delclip]');
        if (del) {
            e.stopPropagation();
            this.deleteClip(parseInt(del.dataset.delclip));
            return;
        }
        let card = t.closest('[data-clip]');
        if (card) {
            if (this.big?.clip && this.sel != parseInt(card.dataset.clip)) {
                this.closeBig();
            }
            this.sel = parseInt(card.dataset.clip);
            this.render();
            return;
        }
        let act = t.closest('[data-act]')?.dataset.act;
        if (act == 'new') this.newProject();
        else if (act == 'open') this.openList();
        else if (act == 'save') this.save(false);
        else if (act == 'saveas') this.save(true);
        else if (act == 'workflow') this.saveWorkflow();
        else if (act == 'ownfilm') this.generateOwn();
        else if (act == 'makemissing') this.makeMissing(false);
        else if (act == 'makeenabled') this.makeEnabled();
        else if (act == 'makefilm') this.makeMissing(true);
        else if (act == 'donefilm') this.showDoneFilm();
        else if (act == 'playfilm') this.playFilm();
        else if (act == 'generate') {
            // owner: "clicking generate should close the panel"
            this.close();
            this.picturesReady().then(() => document.getElementById('alt_generate_button')?.click());
        }
        else if (act == 'addcontinue') {
            this.addContinued();
        }
        else if (act == 'addspeaker') {
            this.addSpeaker();
        }
        else if (t.closest('[data-delspk]')) {
            this.deleteSpeaker(t.closest('[data-delspk]').dataset.delspk);
        }
        else if (act == 'addclip') {
            let pick = this.root.querySelector('[data-nexttmpl]').value;
            this.nextTemplate = null;
            this.addClip(pick);
        }
        else if (act == 'insertclip') {
            let pick = this.root.querySelector('[data-nexttmpl]').value;
            this.nextTemplate = null;
            this.insertClip(pick);
        }
        else if (act == 'addpics') this.root.querySelector('.vsp-paste').classList.toggle('show');
        else if (act == 'picbox') this.fromPicBox();
        else if (act == 'addpaths') this.addPaths(this.root.querySelector('.vsp-paste textarea').value);
        if (act) {
            return;
        }
        let x;
        if ((x = t.closest('[data-delpic]'))) {
            this.proj.pictures.splice(parseInt(x.dataset.delpic), 1);
            this.markDirty();
            this.render();
        }
        else if ((x = t.closest('[data-dellora]'))) {
            let [si, li] = x.dataset.dellora.split(':').map(n => parseInt(n));
            this.editDoc(doc => doc.clips[this.sel].stages[si].loras.splice(li, 1));
            this.render();
        }
        else if ((x = t.closest('[data-loraothers]'))) {
            let [si, li] = x.dataset.loraothers.split(':').map(n => parseInt(n));
            this.addLoraToOthers(si, li);
        }
        else if ((x = t.closest('[data-addlora]'))) {
            this.openLoraPicker(parseInt(x.dataset.addlora));
        }
        else if ((x = t.closest('[data-delstage]'))) {
            let si = parseInt(x.dataset.delstage);
            if (confirm(`Delete stage S${si} of Clip ${this.sel + 1}?`)) {
                this.editDoc(doc => doc.clips[this.sel].stages.splice(si, 1));
                this.render();
            }
        }
        else if (t.closest('[data-addstage]')) {
            this.editDoc(doc => {
                let stages = doc.clips[this.sel].stages;
                let copy = JSON.parse(JSON.stringify(stages[stages.length - 1]));
                copy.id = `stage_${this.sel}_${Date.now()}`;
                stages.push(copy);
            });
            this.render();
        }
        else if ((x = t.closest('[data-delref]'))) {
            this.editDoc(doc => doc.clips[this.sel].references.splice(parseInt(x.dataset.delref), 1));
            this.render();
        }
        else if (t.closest('[data-copypics]')) {
            this.copyPictures();
        }
        else if ((x = t.closest('[data-lastframe]'))) {
            x.disabled = true;
            this.lastFrameReference();
        }
        else if (t.closest('[data-pickpic]')) {
            this.pickPicture();
        }
        else if ((x = t.closest('[data-addkf]'))) {
            if (x.dataset.addkf == 'pic') {
                this.pickPicture(`Keyframe picture for Clip ${this.sel + 1}`, path => this.keyframePicture(-1, path, true));
            }
            else {
                // VideoStages' buildDefaultRef: the refiner output at frame 1
                this.editDoc(d => this.addKeyframe(d.clips[this.sel], { source: 'Refiner', uploadFileName: null, uploadedImage: null, frame: 1, fromEnd: false }));
                this.render(true);
            }
        }
        else if ((x = t.closest('[data-kfpic]'))) {
            let ki = parseInt(x.dataset.kfpic);
            this.pickPicture(`Picture for Keyframe ${ki}`, path => this.keyframePicture(ki, path));
        }
        else if (t.closest('[data-src-remove]')) {
            this.editDoc(d => d.clips[this.sel].initVideo = null);
            this.render(true);
        }
        else if (t.closest('[data-au-remove]')) {
            this.editDoc(d => {
                let c = d.clips[this.sel];
                c.uploadedAudio = null;
                c.uploadedAudioDurationSeconds = 0;
                c.uploadedAudioStartSeconds = 0;
                c.uploadedAudioLengthSeconds = 0;
            });
            this.render(true);
        }
        else if (t.closest('[data-au-nocontrol]')) {
            this.editDoc(d => d.clips[this.sel].clipLengthFromControlNet = false);
            this.render(true);
        }
        else if ((x = t.closest('[data-delkf]'))) {
            this.editDoc(d => this.removeKeyframe(d.clips[this.sel], parseInt(x.dataset.delkf)));
            this.render(true);
        }
        else if (t.closest('[data-vstab]')) {
            this.close();
            document.querySelector('a[href="#VideoStages-Timeline-Tab"]')?.click();
        }
    }

    pickPicture(title = `Picture for Clip ${this.sel + 1}`, onPick = path => this.setReference(this.sel, path)) {
        if (!this.proj.pictures.length) {
            this.fail('MoviePanel: the project has no pictures yet (Pic box… or Add… under Project pictures).');
            return;
        }
        let pop = this.popup(`<span style="font-weight:600">${this.esc(title)}</span>`,`<div class="pb">${this.proj.pictures.map((p, i) => `<div class="vsp-lcard" data-i="${i}"><img data-pic="${this.esc(p)}" style="object-fit:contain"><div>${this.esc(this.baseName(p))}</div></div>`).join('')}</div>`);
        pop.querySelectorAll('[data-pic]').forEach(img => this.image(img.dataset.pic).then(src => img.src = src, e => img.alt = e.message));
        pop.querySelector('.pb').addEventListener('click', e => {
            let card = e.target.closest('[data-i]');
            if (card) {
                pop.remove();
                onPick(this.proj.pictures[parseInt(card.dataset.i)]);
            }
        });
    }

    /** "Pic box…" under Project pictures (owner 2026-12-25: "the picbox needs to be callable from the panel"): the pic box's pictures with
     * its filter and label chips, newest first. A click adds a picture to the project pictures; the window stays open for more. */
    async fromPicBox() {
        let data;
        try {
            data = await this.request('PicBoxList', {});
        }
        catch (e) {
            this.fail(`MoviePanel: the pic box could not be read: ${e.message}`);
            return;
        }
        let items = data.items.slice().sort((a, b) => a.added < b.added ? 1 : a.added > b.added ? -1 : 0);
        let labels = (typeof toolboxUI != 'undefined' && toolboxUI.settings?.picbox_labels) || [];
        let box = typeof picBoxUI != 'undefined' ? picBoxUI : null;
        let name = item => box ? box.picName(item) : this.baseName(item.path);
        let nick = item => box ? box.nick(item.model) : item.model;
        let state = { find: '', status: null };
        let pop = this.popup(`<span style="font-weight:600;white-space:nowrap">Pic box</span><span class="vsp-soft" style="white-space:nowrap">click a picture to add it to the project pictures</span>`
            + `<input type="text" class="vsp-pbfind" placeholder="Filter…" spellcheck="false"><span class="vsp-pbchips"></span>`, `<div class="pb"></div>`);
        let has = item => this.proj.pictures.includes(this.localPath(item.path));
        let draw = () => {
            let chip = (text, value, colour) => `<span class="vsp-pbchip${state.status === value ? ' on' : ''}" data-status="${value === null ? '\u0001' : this.esc(value)}"`
                + `${colour ? ` style="background:${this.esc(colour)};color:${PicBoxUI.textColour(colour)}"` : ''}>${this.esc(text)}</span>`;
            pop.querySelector('.vsp-pbchips').innerHTML = chip(`All ${items.length}`, null) + labels.map(l => chip(`${l.word} ${items.filter(i => i.status == l.word).length}`, l.word, l.colour)).join('')
                + chip(`no label ${items.filter(i => !i.status).length}`, '');
            let find = state.find.trim().toLowerCase();
            let shown = items.filter(item => (state.status === null || item.status == state.status)
                && (!find || `${item.note} ${item.path} ${nick(item)} ${item.model} ${item.status}`.toLowerCase().includes(find)));
            pop.querySelector('.pb').innerHTML = shown.map(item => {
                let colour = labels.find(l => l.word == item.status)?.colour;
                return `<div class="vsp-lcard${has(item) ? ' has' : ''}" data-path="${this.esc(item.path)}" title="${this.esc(item.path)}"><img alt="" style="object-fit:contain"><div>${this.esc(name(item))}`
                    + `${item.status ? ` <span class="vsp-pblabel"${colour ? ` style="background:${this.esc(colour)};color:${PicBoxUI.textColour(colour)}"` : ''}>${this.esc(item.status)}</span>` : ''}`
                    + `${item.note ? `<small>${this.esc(item.note)}</small>` : ''}<small class="vsp-pbin">in the project</small></div></div>`;
            }).join('') || '<span class="vsp-hint">no pictures</span>';
            for (let card of pop.querySelectorAll('.vsp-lcard')) {
                let path = card.dataset.path, img = card.querySelector('img');
                let set = src => src ? img.src = src : img.alt = 'file not found';
                if (path in this.boxThumbs) {
                    set(this.boxThumbs[path]);
                }
                else {
                    this.request('PicBoxThumb', { path }).then(d => set(this.boxThumbs[path] = d.missing ? '' : d.image), e => img.alt = e.message);
                }
            }
        };
        this.boxThumbs = this.boxThumbs || {};
        pop.querySelector('.vsp-pbfind').addEventListener('input', e => {
            state.find = e.target.value;
            draw();
        });
        pop.addEventListener('click', e => {
            let chip = e.target.closest('[data-status]'), card = e.target.closest('.vsp-lcard');
            if (chip) {
                state.status = chip.dataset.status == '\u0001' ? null : chip.dataset.status;
                draw();
            }
            else if (card && !card.classList.contains('has')) {
                this.proj.pictures.push(this.localPath(card.dataset.path));
                card.classList.add('has');
                this.markDirty();
                this.render(true);
            }
        });
        draw();
    }

    async addPaths(text) {
        let paths = text.split('\n').map(p => p.trim()).filter(p => p).map(p => this.localPath(p));
        let bad = [];
        for (let p of paths) {
            try {
                await this.image(p);
                if (!this.proj.pictures.includes(p)) {
                    this.proj.pictures.push(p);
                }
            }
            catch (e) {
                bad.push(e.message);
            }
        }
        this.markDirty();
        this.render();
        if (bad.length) {
            this.fail(bad.join('\n'));
        }
    }

    onChange(e) {
        let t = e.target;
        if (t.dataset.nosound) {
            this.proj.noSound = t.checked; // kept in the project's file
            this.big?.el.querySelectorAll('video').forEach(v => v.muted = t.checked);
            this.markDirty();
            return;
        }
        if (t.dataset.same) {
            this.proj.perClip = !t.checked; // kept in the project's file: a project with different models per clip opens with it off
            this.markDirty();
            return;
        }
        if (t.dataset.seed) {
            this.typeSeed(t.dataset.seed, t.value);
            return;
        }
        if (t.dataset.startpic) {
            let id = this.readDoc().clips[this.sel]?.id;
            if (this.sel == 0) {
                this.proj.startPicture = t.checked;
            }
            else {
                ((this.proj.starts ??= {})[id] ??= { crop: null }).on = t.checked;
            }
            this.markDirty();
            this.render(true);
            return;
        }
        if (t.dataset.enable) {
            let toggle = document.getElementById('input_group_content_videostages_toggle');
            if (toggle && toggle.checked != t.checked) {
                toggle.click();
            }
            return;
        }
        if (t.dataset.nexttmpl) {
            this.nextTemplate = t.value;
            return;
        }
        if (t.dataset.out) {
            this.changeOutput(t.dataset.out, t.value);
            return;
        }
        if (t.dataset.spk) {
            let [id, key] = t.dataset.spk.split(':');
            this.setSpeaker(id, key, t.value);
            return;
        }
        let doc = this.readDoc();
        let clip = doc.clips[this.sel];
        if (!clip) {
            return;
        }
        let f = this.proj.fields[clip.id];
        if (t.tagName == 'SELECT' && t.value == '\u0001') {
            let own = prompt('Your own text:', '');
            if (own === null) {
                this.render(true);
                return;
            }
            t.insertAdjacentHTML('beforeend', `<option>${this.esc(own)}</option>`);
            t.value = own;
        }
        if (t.dataset.finaltext) {
            this.setClipBody(this.sel, t.value.trim());
            this.markDirty();
            this.render(true);
            return;
        }
        if (t.dataset.copyprompt) {
            if (t.value !== '') {
                this.copyPrompt(parseInt(t.value));
            }
            return;
        }
        if (t.dataset.tmpl) {
            this.changeTemplate(clip, t.value);
            return;
        }
        if (t.dataset.raw) {
            if (!f) {
                f = this.proj.fields[clip.id] = { template: this.RAW, values: {}, raw: '' };
            }
            f.raw = t.value;
            this.writeClip(this.sel);
            return;
        }
        if (t.dataset.val !== undefined && f) {
            f.values = f.values || {};
            f.values[t.dataset.val] = t.value;
            this.takeSpeakers(f);
            this.writeClip(this.sel);
            this.render(true);
            return;
        }
        if (t.dataset.pval !== undefined) {
            this.proj.project_fields[t.dataset.pval] = t.value;
            doc.clips.forEach((c, i) => this.writeClip(i));
            this.render(true);
            return;
        }
        if (t.dataset.join) {
            this.editDoc(d => {
                d.clips[parseInt(t.dataset.join)].boundaryOut = t.value;
            });
            if (t.value == 'continue') {
                this.continuePrompt(parseInt(t.dataset.join) + 1);
            }
            this.render(true);
            return;
        }
        if (t.dataset.joinov) {
            let value = parseFloat(t.value);
            if (isNaN(value)) {
                this.fail(`MoviePanel: '${t.value}' is not a number.`);
                return;
            }
            this.editDoc(d => {
                d.clips[parseInt(t.dataset.joinov)].boundaryOutOverlap = value;
            });
            this.render(true);
            return;
        }
        if (t.dataset.clipKey) {
            let key = t.dataset.clipKey;
            let value = t.type == 'checkbox' ? t.checked : t.dataset.num ? parseFloat(t.value) : t.value;
            if (typeof value == 'number' && isNaN(value)) {
                this.fail(`MoviePanel: '${t.value}' is not a number.`);
                return;
            }
            if (key == 'customSteps') {
                value = value == 'custom' || undefined; // VideoStages' Step Method (clipBasics.ts): Normal / Custom
            }
            this.editDoc(d => {
                if (key == 'skipped') {
                    // VideoStages' applySkipSuffix: skips this clip and all after it; taking it off starts at the first skipped clip
                    let start = value ? this.sel : Math.max(0, d.clips.findIndex(c => c.skipped === true));
                    d.clips.slice(start).forEach(c => c.skipped = value);
                    return;
                }
                d.clips[this.sel][key] = value;
                if (key == 'duration') {
                    this.clampKeyframes(d.clips[this.sel]);
                }
            });
            this.render(true);
            return;
        }
        if (t.dataset.skey) {
            let si = parseInt(t.dataset.stage), key = t.dataset.skey;
            let value = t.type == 'checkbox' ? t.checked : t.type == 'number' ? parseFloat(t.value) : t.value;
            if (typeof value == 'number' && isNaN(value)) {
                this.fail(`MoviePanel: '${t.value}' is not a number.`);
                return;
            }
            this.editDoc(d => {
                let c = d.clips[this.sel], stage = c.stages[si];
                if (key == 'audioOnly') {
                    // as VideoStages: the old clip-wide flag of the first clip is cleared, the stage keeps it (or drops it)
                    if (this.sel == 0 && c.audioOnly === true) {
                        c.audioOnly = false;
                    }
                    stage.audioOnly = value || undefined;
                }
                else if (key == 'modelAttentionBackendEnabled' || key == 'useSparseAttentionEnabled') {
                    let base = key.replace(/Enabled$/, '');
                    stage[key] = value;
                    stage[base] = this.root.querySelector(`select[data-stage="${si}"][data-skey="${base}"]`)?.value ?? stage[base];
                }
                else if (key == 'modelAttentionBackend' || key == 'useSparseAttention') {
                    // as VideoStages: picking a value switches it on
                    stage[key] = value;
                    stage[key + 'Enabled'] = true;
                }
                else {
                    stage[key] = value;
                }
                let shared = key.replace(/Enabled$/, '');
                if (!this.proj.perClip && this.SHARED.some(s => s.key == shared)) {
                    d.clips.forEach(other => other !== c && this.shareIntoDraft(other.id, stage, si, shared) || this.copyShared(stage, other.stages?.[si], shared));
                }
            });
            this.render(true);
            return;
        }
        if (t.dataset.src) {
            this.changeSourceVideo(t.dataset.src, t.value);
            return;
        }
        if (t.dataset.au) {
            this.changeAudio(t.dataset.au, t);
            return;
        }
        if (t.dataset.kfkey) {
            let ki = parseInt(t.dataset.kf), key = t.dataset.kfkey;
            let value = t.type == 'checkbox' ? t.checked : t.value;
            if (key == 'frame') {
                value = Math.round(parseFloat(t.value));
                if (isNaN(value)) {
                    this.fail(`MoviePanel: '${t.value}' is not a number.`);
                    return;
                }
                let max = this.keyframeMax(clip);
                value = Math.max(1, max ? Math.min(max, value) : value);
            }
            this.editDoc(d => {
                let k = d.clips[this.sel].keyframes[ki];
                k[key] = value;
                if (key == 'source' && value != 'Upload') {
                    k.uploadedImage = null; // as VideoStages: only an upload keeps its picture
                    k.uploadFileName = null;
                }
            });
            this.render(true);
            return;
        }
        if (t.dataset.kfs) {
            let [si, ki] = t.dataset.kfs.split(':').map(n => parseInt(n));
            let value = parseFloat(t.value);
            if (isNaN(value)) {
                this.fail(`MoviePanel: '${t.value}' is not a number.`);
                return;
            }
            value = Math.min(1, Math.max(0, Math.round(value * 10) / 10));
            this.editDoc(d => {
                let s = d.clips[this.sel].stages[si];
                s.keyframeStrengths = s.keyframeStrengths || [];
                while (s.keyframeStrengths.length <= ki) {
                    s.keyframeStrengths.push(1);
                }
                s.keyframeStrengths[ki] = value;
            });
            this.render(true);
            return;
        }
        if (t.dataset.lora) {
            let [si, li] = t.dataset.lora.split(':').map(n => parseInt(n));
            let value = parseFloat(t.value);
            if (isNaN(value)) {
                this.fail(`MoviePanel: '${t.value}' is not a number.`);
                return;
            }
            this.editDoc(d => d.clips[this.sel].stages[si].loras[li].weight = value);
        }
    }

    refreshFinal(f) {
        let box = this.root.querySelector('textarea[readonly][data-box]');
        if (box && f) {
            box.value = this.renderClip(f, this.isContinued(this.sel, this.readDoc()));
        }
        this.root.querySelector('.vsp-warn')?.remove();
    }

    async changeTemplate(clip, template) {
        let f = this.proj.fields[clip.id];
        if (!template) {
            this.render(true);
            return;
        }
        let hadText = f ? (f.template == this.RAW ? (f.raw || '').trim() : '') : (this.clipBody(this.sel) || '').trim();
        if (template != this.RAW && hadText && !confirm('The clip\'s prompt text is replaced by the template\'s fields. Go on?')) {
            this.render(true);
            return;
        }
        await this.loadTemplates();
        let doc = this.readDoc();
        let previous = this.sel > 0 ? this.proj.fields[doc.clips[this.sel - 1].id] : null;
        let fresh = this.newFields(template, previous);
        if (template == this.RAW) {
            fresh.raw = f ? this.renderClip(f, this.isContinued(this.sel, doc)) : (this.clipBody(this.sel) || '');
        }
        else if (f && f.template != this.RAW) {
            for (let key of Object.keys(fresh.values)) {
                if (f.values?.[key] !== undefined) {
                    fresh.values[key] = f.values[key];
                }
            }
        }
        this.proj.fields[clip.id] = fresh;
        this.writeClip(this.sel);
        this.render(true);
    }

    onKey(e) {
        if (e.key == 'F8' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.toggle();
        }
        else if ((e.key == 'ArrowLeft' || e.key == 'ArrowRight') && this.isOpen() && this.big?.list && !this.root.querySelector('.vsp-pop')) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.stepBig(e.key == 'ArrowLeft' ? -1 : 1);
        }
        else if (e.key == 'Escape' && this.isOpen()) {
            e.preventDefault();
            e.stopImmediatePropagation();
            let pop = this.root.querySelector('.vsp-pop'), swarms = typeof imageFullView != 'undefined' && imageFullView.isOpen();
            swarms ? imageFullView.close() : pop ? pop.remove() : this.big ? this.closeBig() : this.close();
        }
    }

    /** ComfyUI is a page of its own inside the Comfy tab and keeps its key presses to itself: F8 has to be listened for in there
     * too (owner 2026-12-23: "until you're on the comfy tab, where it stops working"). Looked at again and again because the
     * tab loads late and anew. */
    watchComfy() {
        let inner = document.getElementById('comfy_workflow_frame')?.contentDocument;
        if (!inner || inner === this.comfyDoc) {
            return;
        }
        this.comfyDoc = inner;
        inner.addEventListener('keydown', e => {
            this.onKey(e);
            if (this.isOpen()) {
                document.activeElement?.blur(); // the keys go to the panel now, not to ComfyUI under it
                window.focus();
            }
        }, true);
    }

    // ---------- start ----------

    start() {
        this.root = document.createElement('div');
        this.root.id = 'vsp';
        document.body.appendChild(this.root);
        // what render() rewrites; the lightbox lies beside it, so a redraw does not take it out of the page (that would end full screen)
        this.page = document.createElement('div');
        this.page.className = 'vsp-page';
        this.root.appendChild(this.page);
        // Leaving a changed field redraws the panel. During a mouse press that swapped the pressed button for a new one and the
        // click was lost (owner: "i often have to click generate twice") - so no redraw between mouse down and up.
        this.root.addEventListener('mousedown', () => this.pressed = true, true);
        window.addEventListener('mouseup', () => this.release(), true);
        // a mouse up the page never gets (select list, drag, outside the window)
        window.addEventListener('mousemove', e => e.buttons == 0 && this.release(), true);
        window.addEventListener('keydown', () => this.release(), true);
        // Owner 2026-12-25: "the sound plays in BOTH windows when a clip is done", "swarm should STAY paused, from the moment it arrives,
        // until i go there and click play". While the panel is open, a video that Swarm starts is paused at once (the panel covers it, so
        // nobody clicked it); a video started in the panel also pauses one of Swarm's that was already playing when the panel was opened.
        document.addEventListener('play', e => {
            let video = e.target;
            if (!(video instanceof HTMLMediaElement) || !this.isOpen()) {
                return;
            }
            let mine = v => this.root.contains(v) || !!v.closest('#image_fullview_modal'); // Swarm's full view, opened from the panel
            if (mine(video)) {
                document.querySelectorAll('video, audio').forEach(v => !mine(v) && !v.paused && v.pause());
            }
            else {
                video.pause();
            }
        }, true);
        this.root.addEventListener('click', e => this.onClick(e));
        this.root.addEventListener('input', e => {
            e.target.dataset?.raw && this.growPrompt();
            this.nextWhileTyping(e.target);
        });
        // capture: a real pick in a select reaches it as a NON-bubbling 'change' sent by a page script (isTrusted false) -
        // a bubbling listener never heard it (owner: "change does not update the section")
        this.root.addEventListener('change', e => {
            if (e.target.tagName == 'SELECT') {
                this.pressed = false; // picked from its list: the press is over
            }
            this.onChange(e);
        }, true);
        this.root.addEventListener('focusout', () => setTimeout(() => {
            if (this.renderPending) {
                this.render();
            }
        }, 0));
        this.root.addEventListener('keydown', e => {
            if (e.key != 'Escape' && e.key != 'F8') {
                e.stopPropagation();
            }
        });
        document.addEventListener('keydown', e => this.onKey(e), true);
        setInterval(() => this.watchComfy(), 1000);
        this.guardGenerate();
        let watch = () => {
            let data = this.dataInput(), promptBox = this.promptInput();
            if (!data || !promptBox) {
                setTimeout(watch, 500);
                return;
            }
            let outside = () => {
                if (!this.own && this.isOpen()) {
                    clearTimeout(this.outsideTimer);
                    this.outsideTimer = setTimeout(() => this.render(), 150);
                }
            };
            data.addEventListener('change', outside);
            promptBox.addEventListener('change', outside);
        };
        watch();
        let lookForLost = () => {
            if (!this.dataInput()?.value.trim() || !document.querySelector('a[href="#VideoStages-Timeline-Tab"]')) {
                setTimeout(lookForLost, 500);
                return;
            }
            this.fillFrom = Date.now() + 3000;
            setInterval(() => this.lookForLost(), 1000);
        };
        lookForLost();
        setInterval(() => this.keepTick(), 1000);
        if (this.proj.line?.length && !this.proj.run) {
            this.dropLine(this.proj, 0); // the page went away in between: nothing starts by itself hours later
            this.saveProj();
        }
        setInterval(() => this.watchRun(), 3000);
        let addButton = () => {
            // beside VideoStages' own tab; without VideoStages at the end of the same row (Swarm's bottom bar)
            let link = document.querySelector('a[href="#VideoStages-Timeline-Tab"]'), row = document.getElementById('bottombartabcollection');
            if (!link && !(row && this.promptInput() && !this.hasVs())) {
                setTimeout(addButton, 500);
                return;
            }
            let item = document.createElement('li');
            item.className = 'nav-item';
            item.innerHTML = `<a class="nav-link vsp-openbtn" title="Open the MoviePanel (F8)">MoviePanel</a>`;
            item.querySelector('a').addEventListener('click', e => {
                e.preventDefault();
                this.open();
            });
            if (link) {
                link.closest('li').after(item);
            }
            else {
                row.append(item);
            }
        };
        addButton();
    }
}

let vsPanel = new VSPanelUI();
vsPanel.holdMediaMessage(); // now, not at session start: others are quicker
vsPanel.keepSwitch();
sessionReadyCallbacks.push(() => vsPanel.start());
postParamBuildSteps.push(() => vsPanel.fieldsRebuilt());
