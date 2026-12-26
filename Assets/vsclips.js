/**
 * MoviePanel: single clips, kept in versions (owner 2026-12-24: "redoing clips is the way forward, given the things that can go wrong without it
 * being user's 'fault'"). Every clip is made by a run of its own (VSWorkflow.film with a folder) and kept on this Swarm's PC by VSPanelClips.cs
 * with its prompt and settings; the film is joined from the kept clips. More methods of VSPanelUI, loaded after vspanel.js.
 *
 * proj.film          the film's own name = its folder
 * proj.takes[clipId] {key: the clip's folder, pick: 'v002' = goes into the film, view: what the fields show, drafts: [{id, snap}]}
 *                    view = a version ('v002') or a draft's id. A draft is a [next]: a prompt and settings not made yet.
 * proj.run           the clip being made: {clip, key, version, folder}
 * proj.line          what waits for it: {clip, take} or {film: true}
 *
 * A version can also be a finished video (info.video = the file it was copied from): the clip's Source video.
 *
 * The fields always show the clip's 'view'. A version never changes: as soon as the fields differ from it, they are a new draft.
 */
Object.assign(VSPanelUI.prototype, {

    // ---------- what there is ----------

    newKey(kind) {
        return `${kind}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
    },

    takesOf(clipId) {
        this.proj.takes = this.proj.takes || {};
        let t = this.proj.takes[clipId];
        if (!t) {
            let id = this.newKey('n');
            t = this.proj.takes[clipId] = { key: this.newKey('c'), pick: null, view: id, drafts: [{ id, snap: null }] };
        }
        return t;
    },

    isVersion(take) {
        return /^v\d+$/.test(take || '');
    },

    /** The kept versions of a clip, oldest first; null = the list is not read yet. */
    versionsOf(clipId) {
        if (!this.proj.film) {
            return [];
        }
        return this.versionsFilm == this.proj.film ? this.versions[this.takesOf(clipId).key] || [] : null;
    },

    version(clipId, name) {
        return this.versionsOf(clipId)?.find(v => v.version == name);
    },

    /** The version that goes into the film, if it is there and finished. */
    picked(clipId) {
        let v = this.version(clipId, this.takesOf(clipId).pick);
        return v?.done && v.info ? v : null;
    },

    shortName(take) {
        return this.isVersion(take) ? `v${parseInt(take.substring(1))}` : 'next';
    },

    async loadVersions() {
        let film = this.proj.film;
        if (!film) {
            return;
        }
        let d = await this.request('VSPanelClipList', { film });
        if (film != this.proj.film) {
            return; // another project was opened meanwhile
        }
        let news = JSON.stringify(d.clips) != JSON.stringify(this.versions) || this.versionsFilm != film;
        this.versions = d.clips;
        this.versionsFilm = film;
        let bad = Object.values(d.clips).flat().filter(v => v.error).map(v => v.error);
        if (bad.length && this.versionsBad != bad.join('\n')) {
            this.versionsBad = bad.join('\n');
            this.fail(`MoviePanel: kept clips that cannot be used:\n${this.versionsBad}`);
        }
        if (!this.proj.filmsLooked) {
            this.proj.filmsLooked = true;
            this.findFilms();
        }
        return news;
    },

    // ---------- the seed of each clip (owner 2026-12-24: "why the HELL do i have to go to swarm's seed / THAT BELONGS IN THE PANEL, like in the
    // flow"). As there: a number, a padlock and a dice per clip. Swarm's own Seed field is not used. ----------

    newSeed() {
        return Math.floor(Math.random() * 2147483647);
    },

    /** What the field shows: {seed, lock, typed}. Neither locked nor typed (or rolled) = the seed that was used, the next run takes a new one. */
    seedOf(clipId) {
        let own = this.proj.seeds?.[clipId], view = this.takesOf(clipId).view;
        if (own?.lock || own?.typed) {
            return own;
        }
        let made = v => v?.info?.made?.seed >= 0 ? v.info.made.seed : null;
        return { seed: (this.isVersion(view) ? made(this.version(clipId, view)) : own?.seed ?? made((this.versionsOf(clipId) || []).at(-1))) ?? null };
    },

    /** The seed for the clip's next run. */
    nextSeed(clipId) {
        let own = this.proj.seeds?.[clipId];
        return own?.lock || own?.typed ? own.seed : this.newSeed();
    },

    /** A run has it now: a typed one counts once, a locked one stays. */
    seedUsed(clipId, seed) {
        if (!this.proj.seeds?.[clipId]?.lock) {
            (this.proj.seeds ??= {})[clipId] = { seed };
        }
    },

    /** The version in the fields becomes a [next]: its seed stays in the field, so that the padlock can still be closed on it. */
    seedStays(clipId, v) {
        let own = this.proj.seeds?.[clipId], seed = v?.info?.made?.seed;
        if (seed >= 0 && !own?.lock && !own?.typed) {
            (this.proj.seeds ??= {})[clipId] = { seed };
        }
    },

    setSeed(clipId, state) {
        (this.proj.seeds ??= {})[clipId] = state;
        this.markDirty();
        let now = this.root?.querySelector('.vsp-seed'), i = this.readDoc().clips.findIndex(c => c.id == clipId);
        if (now && i == this.sel) { // only this piece: a full redraw would swallow a click on Redo right after typing
            now.outerHTML = this.seedHtml(clipId);
        }
    },

    typeSeed(clipId, text) {
        text = text.trim();
        if (text && !/^\d{1,15}$/.test(text)) {
            this.fail(`MoviePanel: '${text}' is not a seed, only digits are.`);
            this.setSeed(clipId, this.seedOf(clipId));
            return;
        }
        this.setSeed(clipId, text ? { seed: parseInt(text), lock: !!this.proj.seeds?.[clipId]?.lock, typed: true } : {});
    },

    lockSeed(clipId) {
        let now = this.seedOf(clipId);
        this.setSeed(clipId, now.lock ? { seed: now.seed } : { seed: now.seed ?? this.newSeed(), lock: true });
    },

    rollSeed(clipId) {
        this.setSeed(clipId, { seed: this.newSeed(), lock: !!this.proj.seeds?.[clipId]?.lock, typed: true });
    },

    seedHtml(clipId) {
        let s = this.seedOf(clipId), counts = s.lock || s.typed;
        return `<span class="vsp-seed"><label for="vsp_seed">Seed</label><input type="text" id="vsp_seed" data-seed="${clipId}" value="${s.seed ?? ''}" placeholder="random"${counts ? '' : ' class="was"'} title="${s.lock ? 'Locked: every run of this clip takes this seed' : s.typed ? 'The next run takes this seed, the one after it a new one' : 'Grey = the seed this was made with; the next run takes a new one. Type a number to use it once, close the padlock to keep it'}">`
            + `<button class="vsp-btn small${s.lock ? ' locked' : ''}" data-seedlock="${clipId}" title="${s.lock ? 'Closed: every run takes this seed. Click to open' : 'Open: every run takes a new seed. Click to keep the one shown'}">${s.lock ? '🔒' : '🔓'}</button>`
            + `<button class="vsp-btn small" data-seedroll="${clipId}" title="A new seed now">🎲</button></span>`;
    },

    // ---------- a clip's prompt and settings as one piece ----------

    /** What is on screen for clip i. The joins are not in it, they belong to the project. */
    snapOf(i, doc) {
        let clip = JSON.parse(JSON.stringify(doc.clips[i])), problems = this.saveProblems;
        this.stripClip(clip, i);
        this.saveProblems = problems;
        for (let key of ['id', 'hue', 'skipped', 'boundaryOut', 'boundaryOutOverlap']) {
            delete clip[key];
        }
        let fields = this.proj.fields[doc.clips[i].id];
        return { clip, fields: fields ? JSON.parse(JSON.stringify(fields)) : null, text: this.workflowText(i, doc) || '', start: this.startsWithPicture(i, doc), crop: this.cropOf(i, doc) };
    },

    /** Two pieces with the same print are the same to the owner: order, ids and "not there / off / empty" do not count. */
    printOf(snap) {
        let plain = v => {
            if (Array.isArray(v)) {
                return v.length ? v.map(x => plain(x) ?? null) : undefined;
            }
            if (v && typeof v == 'object') {
                let keys = Object.keys(v).filter(k => !['id', 'data'].includes(k)).sort().map(k => [k, plain(v[k])]).filter(([, x]) => x !== undefined);
                return keys.length ? keys : undefined;
            }
            return v === null || v === undefined || v === false || v === '' ? undefined : `${v}`;
        };
        return JSON.stringify(plain(snap)) ?? '';
    },

    /** The stored piece of a take that the fields do not show. */
    storedSnap(clipId, take) {
        return this.isVersion(take) ? this.version(clipId, take)?.info?.snap : this.takesOf(clipId).drafts.find(d => d.id == take)?.snap;
    },

    snapOfTake(i, take, doc) {
        let id = doc.clips[i].id;
        return take == this.takesOf(id).view ? this.snapOf(i, doc) : this.storedSnap(id, take);
    },

    /** Fields that no longer show the version they are said to show are a draft of their own: nothing is ever written over. */
    syncTakes(doc) {
        if (!this.keepReady) {
            return; // the page is still loading: older data can be in the fields
        }
        let changed = false;
        doc.clips.forEach((clip, i) => {
            let t = this.takesOf(clip.id);
            if (!this.isVersion(t.view) || !this.versionsOf(clip.id)) {
                return;
            }
            let stored = this.storedSnap(clip.id, t.view);
            if (stored && this.printOf(stored) == this.printOf(this.snapOf(i, doc))) {
                return;
            }
            this.seedStays(clip.id, this.version(clip.id, t.view));
            let id = this.newKey('n');
            t.drafts.push({ id, snap: null, from: t.view });
            t.view = id;
            changed = true;
        });
        if (changed) {
            this.markDirty();
        }
    },

    /** Owner 2026-12-25: "IT SHOULD NOT MAKE A NEXT ON CLICKING ENABLED". A change is only stored when its field is left, so the [next] of a
     * changed version came up at the first click after typing, whatever was clicked. Now it is made at the first key in a field of the clip
     * while a version is shown, and only the row of versions is drawn again (a full redraw would take the cursor). */
    nextWhileTyping(field) {
        if (!this.keepReady || !field.closest?.('.vsp-own') || field.closest('.vsp-pop') || field.dataset?.seed || field.dataset?.say) {
            return;
        }
        let doc = this.readDoc(), i = this.sel, clip = doc.clips[i];
        let t = clip && this.takesOf(clip.id);
        if (!t || !this.isVersion(t.view) || !this.versionsOf(clip.id)) {
            return;
        }
        this.seedStays(clip.id, this.version(clip.id, t.view));
        let id = this.newKey('n');
        t.drafts.push({ id, snap: null, from: t.view });
        t.view = id;
        this.markDirty();
        let made = document.createElement('div');
        made.innerHTML = this.takesRow(clip, i, doc);
        let old = this.root.querySelector('.vsp-takes'), row = made.querySelector('.vsp-takes');
        if (old && row) {
            old.replaceWith(row);
            row.querySelectorAll('img[data-pic]').forEach(img => this.image(img.dataset.pic).then(src => img.src = src, e => img.alt = e.message));
        }
    },

    /** Shows a take of a clip in the fields. What was there stays: a version is kept anyway, a draft is put aside in the row. */
    async showTake(clipId, take) {
        await (this.showing = (this.showing || Promise.resolve()).then(() => this.showTakeNow(clipId, take)).catch(e => this.fail(`MoviePanel: ${e.message}`)));
    },

    async showTakeNow(clipId, take) {
        let t = this.takesOf(clipId), proj = this.proj;
        this.syncTakes(this.readDoc());
        let snap = this.storedSnap(clipId, take);
        if (t.view == take || !snap) {
            return;
        }
        snap = JSON.parse(JSON.stringify(snap));
        // the pictures it was made with belong to the project again, else the clip could not name them
        for (let path of [...(snap.clip.references || []), ...(snap.clip.keyframes || [])].map(x => x.vspPicture).filter(p => p)) {
            if (!this.proj.pictures.some(p => this.baseName(p) == this.baseName(path))) {
                this.proj.pictures.push(path);
            }
        }
        let problems = [];
        await this.fillFiles({ clips: [snap.clip] }, problems);
        let doc = this.readDoc(), i = doc.clips.findIndex(c => c.id == clipId);
        if (proj !== this.proj || i < 0) {
            return;
        }
        this.syncTakes(doc); // changed while the pictures were read
        let old = t.drafts.find(d => d.id == t.view);
        if (old) {
            old.snap = this.snapOf(i, doc);
        }
        let now = doc.clips[i];
        doc.clips[i] = Object.assign(snap.clip, { id: now.id });
        for (let key of ['hue', 'skipped', 'boundaryOut', 'boundaryOutOverlap']) {
            if (now[key] !== undefined) {
                doc.clips[i][key] = now[key];
            }
        }
        if (snap.fields) {
            this.proj.fields[clipId] = snap.fields;
        }
        else {
            delete this.proj.fields[clipId];
        }
        if (i == 0) {
            this.proj.startPicture = snap.start;
        }
        (this.proj.starts ??= {})[clipId] = { on: !!snap.start, crop: snap.crop || null };
        t.view = take;
        this.writeDoc(doc);
        let f = snap.fields;
        let continued = this.isContinued(i, doc); // a clip that continues gets its lines again, any other the text it was made with
        this.setClipBody(i, continued && f && f.template != this.RAW && [this.renderClip(f).trim(), this.renderClip(f, false, false).trim()].includes(snap.text) ? this.renderClip(f, true) : snap.text);
        this.markDirty();
        if (problems.length) {
            this.fail(`MoviePanel, Clip ${i + 1} ${this.shortName(take)}:\n` + problems.join('\n'));
        }
    },

    /** "Same for all clips": a clip that shows a version but has a [next] put aside gets the setting there. True = done, its fields stay. */
    shareIntoDraft(clipId, stage, si, only) {
        let t = this.takesOf(clipId), draft = t.drafts[t.drafts.length - 1];
        if (!this.isVersion(t.view) || !draft?.snap) {
            return false;
        }
        this.copyShared(stage, draft.snap.clip.stages?.[si], only);
        return true;
    },

    // ---------- speech (owner 2026-12-25: "we have no bausteine for the H3 dialogue function"; a line is typed where it happens, in Action).
    // Lines are written in H3's own form (MiniMax's guide 4.4) and nothing else: The young woman with a quiet, breathy voice (S1) says:
    // <d>[English] words</d>. What stands in Action goes to H3 as it is. (Owner 2026-12-26 about a short form that stood here before: "that is
    // NOT the H3 speech syntax", "YOU PUT AN INCORRECT SYNTAX IN".) The project's list of speakers is what "+ Line" writes from. ----------

    /** The 11 languages H3's model page names as stable ("Additional languages are also supported to varying degrees"). */
    LANGUAGES: ['Arabic', 'Chinese', 'English', 'French', 'German', 'Italian', 'Japanese', 'Korean', 'Portuguese', 'Russian', 'Spanish'],

    // ----- lines in the panel's earlier short form, S1 says: "words" (until 2026-12-26). Projects and kept versions hold them, so they are
    // written for H3 exactly as when their clips were made: taking that out changed every such clip against its finished versions (owner
    // 2026-12-26: "you retroactively fucked with my project, which is now useless BECAUSE ALL PROMPTS HAVE CHANGED"). Nothing writes a new
    // line in this form, nothing shows it, and a line in it is never turned into another form. -----

    /** S1 whispers: [German] "words" - the language is the speaker's own when none is given; it may also stand before the colon. */
    speechRe() {
        return /\b(S\d+(?:\s*,\s*S\d+)*)\s+([^:"“”„\n<>\[\]]{1,60}?)\s*(?:\[([^\]\n]*)\]\s*)?:\s*(?:\[([^\]\n]*)\]\s*)?["“„]([^"“”„\n]*)["“”]/g;
    },

    /** "german" -> "German", as H3's guide writes it. */
    languageName(text) {
        text = (text || '').trim();
        return this.LANGUAGES.find(l => l.toLowerCase() == text.toLowerCase()) || text;
    },

    /** The IDs that the short lines in a text name. */
    speakerIds(text) {
        return [...new Set([...`${text || ''}`.matchAll(this.speechRe())].flatMap(m => m[1].split(',').map(s => s.trim())))];
    },

    /** One speaker or several as H3 names them; full = with the voice. */
    speakerName(list, full) {
        return list.map((s, k) => s.who + (full[k] && s.voice ? ` with a ${s.voice} voice` : '')).join(' and ');
    },

    /** Short lines -> H3's form. A line whose speaker is not in 'speakers' stays as typed. */
    speakText(text, speakers) {
        if (!text || !speakers || !Object.keys(speakers).length) {
            return text;
        }
        let said = new Set();
        return text.replace(this.speechRe(), (all, ids, verb, before1, before2, words, offset) => {
            let list = ids.split(',').map(s => s.trim()), who = list.map(id => speakers[id]);
            if (who.some(s => !s)) {
                return all;
            }
            let name = this.speakerName(who, list.map(id => !said.has(id)));
            list.forEach(id => said.add(id));
            let before = text.slice(0, offset);
            if (!before.trim() || /[.!?]["”']?\s+$/.test(before) || /\n\s*$/.test(before)) {
                name = name[0].toUpperCase() + name.slice(1);
            }
            let line = `<d>[${this.languageName(before2) || this.languageName(before1) || who[0].language || 'English'}] ${words.trim()}</d>`, id = `(${list.join(',')})`;
            if (verb.trim().toLowerCase() == 'voiceover') {
                return `${name} ${id} says in an off-screen voiceover: ${line} while ${this.speakerName(who, [])}'s lips remain completely closed.`;
            }
            return `${name} ${id} ${verb.trim()}: ${line}`;
        });
    },

    /** The clip's own copy (fields.speakers) of the speakers its earlier-form lines name. A copy the clip has is never changed: a line stays as
     * it was made, whatever happens to the Speakers list. Only a speaker the clip has no copy of is taken from the list. */
    keepSpeakers(f) {
        if (!f || f.template == this.RAW) {
            return;
        }
        let ids = this.speakerIds(f.values?.action), own = {};
        for (let id of ids) {
            let s = (this.proj.speakers || []).find(x => x.id == id);
            if (f.speakers?.[id]) {
                own[id] = f.speakers[id];
            }
            else if (s && (s.who || '').trim()) {
                own[id] = { who: s.who.trim(), voice: (s.voice || '').trim(), language: (s.language || '').trim() };
            }
        }
        if (Object.keys(own).length) {
            f.speakers = own;
        }
        else {
            delete f.speakers;
        }
    },

    /** IDs in the clip's earlier-form lines that cannot be written out. */
    unknownSpeakers(f) {
        return f && f.template != this.RAW ? this.speakerIds(f.values?.action).filter(id => !f.speakers?.[id]) : [];
    },

    /** Under Action: the parts of a spoken line as fields, in the order H3 writes them (owner 2026-12-26 about the text that stood here: "that's
     * a help file, not a syntax"). "+ Line" writes the line into Action. How is free text (owner: "'how' is filled with EXAMPLES, 'it only
     * understands the following FIVE words' is pure invention"); the one fixed wording of H3's guide, the off-screen voiceover, is a tick box.
     * The fields are the panel's, not the project's: they change nothing until "+ Line". They and the project's Speakers list are one
     * block that folds, right under Action (owner 2026-12-26: "that needs to be collapsible", and about the list that stood below the final
     * prompt: "the final prompt block is squeezed BETWEEN the speech block parts, because that makes sense to noone"). */
    sayLineHtml() {
        let list = this.proj.speakers || [], say = this.say ??= { who: '', how: 'says', voiceover: false, lang: '', words: '' };
        let whos = list.map(s => ({ v: s.id, l: `${s.id} ${s.who || ''}`.trim() }));
        for (let i = 0; i < list.length; i++) {
            for (let k = i + 1; k < list.length; k++) {
                whos.push({ v: `${list[i].id},${list[k].id}`, l: `${list[i].id},${list[k].id} together` });
            }
        }
        if (list.length > 2) {
            whos.push({ v: list.map(s => s.id).join(','), l: `${list.map(s => s.id).join(',')} together` });
        }
        if (!whos.length) {
            whos.push({ v: '', l: 'S1 (new speaker)' });
        }
        if (!whos.some(o => o.v == say.who)) {
            say.who = whos[0].v;
        }
        let lang = say.lang || list.find(s => s.id == say.who.split(',')[0])?.language || 'English';
        let how = say.voiceover ? 'says in an off-screen voiceover' : say.how;
        let row = `<div class="vsp-sayrow">`
            + `<div class="vsp-f"><label>Who</label><select data-say="who" title="Who speaks, from the Speakers list below. The voice is written at a speaker's first line in the clip.">${this.opts(whos, say.who)}</select></div>`
            + `<div class="vsp-f"><label>How</label><input type="text" data-say="how" value="${this.esc(how)}" placeholder="says"${say.voiceover ? ' disabled' : ''} title="Written between the speaker and the words, exactly as you type it"></div>`
            + `<div class="vsp-f"><label>Language</label><select data-say="lang" title="The language tag of this line. It starts on the speaker's own language.">${this.opts([...this.LANGUAGES, { v: '\u0001', l: 'type own…' }], lang)}</select></div>`
            + `<label class="vsp-sayvo" title="H3's fixed wording: says in an off-screen voiceover, and after the words that the lips remain completely closed"><input type="checkbox" data-say="voiceover"${say.voiceover ? ' checked' : ''}> off-screen voiceover</label>`
            + `<div class="vsp-f vsp-saywords"><label>Words</label><input type="text" data-say="words" value="${this.esc(say.words)}" title="What is said, word for word. Left empty, the cursor is put where the words go."></div>`
            + `<div class="vsp-saybtns"><button class="vsp-btn small" data-act="sayline" title="Writes the line into Action where the cursor was, else at its end">+ Line</button>`
            + `<button class="vsp-btn small" data-act="saytag" data-tag="cutoff" title="Writes &lt;cutoff&gt; into Action at the cursor: the end of the video cuts the speech off there">&lt;cutoff&gt;</button>`
            + `<button class="vsp-btn small" data-act="saytag" data-tag="scenetrans" title="Writes &lt;scenetrans&gt; into Action at the cursor: a line that crosses a cut, at the connecting point in both parts">&lt;scenetrans&gt;</button></div></div>`;
        return this.fold('speech', 'Speech', list.length ? list.map(s => `${s.id} ${s.who || ''}`.trim()).join(', ') : 'no speaker yet', row + this.speakersHtml());
    },

    /** One of the fields under Action was changed. */
    sayChanged(t) {
        let say = this.say ??= { who: '', how: 'says', voiceover: false, lang: '', words: '' }, key = t.dataset.say;
        if (key == 'voiceover') {
            say.voiceover = t.checked;
            this.render(true);
        }
        else if (key == 'who') {
            say.who = t.value;
            say.lang = ''; // the new speaker's own language
            this.render(true);
        }
        else if (['how', 'lang', 'words'].includes(key)) {
            say[key] = t.value;
        }
    },

    /** The Action box, and where the cursor is or last was in it (its end when it was never in it). A changed field elsewhere is taken over first. */
    actionSpot() {
        let find = () => this.root.querySelector('textarea[data-box$=":action"]');
        let box = find();
        if (box && document.activeElement != box) {
            document.activeElement?.blur(); // that can draw the panel again, with a new box
            box = find();
        }
        if (!box) {
            return null;
        }
        let clip = box.dataset.box.split(':')[0];
        let at = document.activeElement == box ? box.selectionEnd : this.sayAt?.clip == clip ? Math.min(this.sayAt.pos, box.value.length) : box.value.length;
        return { box, at };
    },

    /** Writes text into Action at 'at', the cursor to 'from'..'to' (counted from 'at'), stored as if typed. */
    intoAction(box, at, text, from, to) {
        box.focus();
        box.value = box.value.slice(0, at) + text + box.value.slice(at);
        box.setSelectionRange(at + from, at + to);
        this.sayAt = { clip: box.dataset.box.split(':')[0], pos: at + to };
        box.dispatchEvent(new Event('change', { bubbles: true })); // the redraw keeps the cursor
    },

    /** "+ Line": the fields under Action as one line in H3's form. The voice stands at a speaker's first line in the clip. A speaker without a
     * description is written as "The speaker", selected to be typed over. Without a speaker in the project S1 is added and the list opened. */
    insertLine() {
        let spot = this.actionSpot(), say = this.say;
        if (!spot || !say) {
            return;
        }
        let { box, at } = spot;
        if (!this.proj.speakers?.length) {
            this.newSpeaker();
        }
        let list = this.proj.speakers, who = say.who.split(',').map(id => list.find(s => s.id == id)).filter(s => s);
        if (!who.length) {
            who = [list[0]];
        }
        let before = box.value.slice(0, at), after = box.value.slice(at);
        let spoke = id => [...before.matchAll(/\((S\d+(?:\s*,\s*S\d+)*)\)/g)].some(m => m[1].split(',').some(x => x.trim() == id));
        let plain = s => (s.who || '').trim() || 'the speaker';
        let name = who.map(s => plain(s) + (s.voice && !spoke(s.id) ? ` with a ${s.voice} voice` : '')).join(' and ');
        if (!before.trim() || /[.!?>]["”']?\s*$/.test(before) || /\n\s*$/.test(before)) {
            name = name[0].toUpperCase() + name.slice(1);
        }
        let how = say.voiceover ? 'says in an off-screen voiceover' : say.how.trim() || 'says';
        let lang = say.lang || who[0].language || 'English', words = say.words.trim();
        let gap = before && !/\s$/.test(before) ? ' ' : '';
        let head = `${gap}${name} (${who.map(s => s.id).join(',')}) ${how}${/[,:]$/.test(how) ? ' ' : ': '}<d>[${lang}] `;
        let tail = `</d>${say.voiceover ? ` while ${who.map(plain).join(' and ')}'s lips remain completely closed.` : ''}`;
        let text = head + words + tail + (after && !/^\s/.test(after) ? ' ' : '');
        say.words = '';
        if (who.length == 1 && !(who[0].who || '').trim()) {
            this.intoAction(box, at, text, gap.length, gap.length + 'the speaker'.length);
        }
        else {
            let to = words ? (head + words + tail).length : head.length;
            this.intoAction(box, at, text, to, to);
        }
    },

    /** <cutoff> or <scenetrans> into Action at the cursor. */
    insertTag(tag) {
        let spot = this.actionSpot();
        if (spot) {
            this.intoAction(spot.box, spot.at, tag, tag.length, tag.length);
        }
    },

    addSpeaker() {
        this.newSpeaker();
        this.render(true);
    },

    newSpeaker() {
        let list = this.proj.speakers ??= [];
        let n = list.reduce((max, s) => Math.max(max, parseInt(s.id.slice(1)) || 0), 0) + 1; // never the ID of a deleted one: old lines would get the new voice
        list.push({ id: `S${n}`, who: '', voice: '', language: 'English' });
        this.markDirty();
    },

    deleteSpeaker(id) {
        let s = (this.proj.speakers || []).find(x => x.id == id);
        if (!s || ((s.who || s.voice) && !confirm(`Delete speaker ${id}${s.who ? ` (${s.who})` : ''}? Lines already in Action stay as they are.`))) {
            return;
        }
        this.proj.speakers = this.proj.speakers.filter(x => x.id != id);
        this.markDirty();
        this.render(true);
    },

    setSpeaker(id, key, value) {
        let s = (this.proj.speakers || []).find(x => x.id == id);
        if (!s || !['who', 'voice', 'language'].includes(key)) {
            return;
        }
        s[key] = value.trim();
        this.markDirty();
        this.render(true);
    },

    /** The project's speakers, in the Speech block under its line fields. They belong to the project: the same list whichever clip is selected. */
    speakersHtml() {
        let list = this.proj.speakers || [];
        let rows = list.map(s => `<div class="vsp-spk"><b>${s.id}</b>`
            + `<input type="text" data-spk="${s.id}:who" value="${this.esc(s.who)}" placeholder="who: the young woman" title="Who speaks, as H3 is to name them">`
            + `<input type="text" data-spk="${s.id}:voice" value="${this.esc(s.voice)}" placeholder="voice: quiet, breathy" title="The voice in words (pitch, timbre, speed, accent). Written as: with a ... voice">`
            + `<select data-spk="${s.id}:language" title="The language + Line writes into the line">${this.opts([...this.LANGUAGES, { v: '\u0001', l: 'type own…' }], s.language || 'English')}</select>`
            + `<span class="vsp-x" data-delspk="${s.id}" title="Delete speaker">✕</span></div>`).join('');
        return `<div class="vsp-saysub">Speakers · ${list.length} (project)</div>` + rows + `<button class="vsp-btn small" data-act="addspeaker" style="margin-top:4px">+ Add speaker</button>`
            + `<div class="vsp-hint" style="margin-top:6px">+ Line writes a line with this description, voice and language. Lines already in Action stay as they are when something is changed here.</div>`;
    },

    // ---------- state ----------

    /** The clips that are in the film: up to the first skipped one. */
    filmClips(doc) {
        let end = doc.clips.findIndex(c => c.skipped);
        return end < 0 ? doc.clips : doc.clips.slice(0, end);
    },

    /** How clip i begins: {join, lock, fade}. */
    joinOf(i, doc) {
        let before = i > 0 ? doc.clips[i - 1] : null, join = before ? before.boundaryOut || 'cut' : 'cut';
        return {
            join, lock: join == 'continue' ? VSWorkflow.lockFrames(Number(before.boundaryOutOverlap ?? 39)) : 0,
            fade: join == 'crossfade' ? Math.round(Number(before.boundaryOutOverlap ?? 0)) : 0
        };
    },

    isRunning(clipId) {
        return this.proj.run?.clip == clipId;
    },

    isWaiting(clipId) {
        return (this.proj.line || []).some(e => e.clip == clipId);
    },

    // ---------- moving and inserting clips (owner 2026-12-25: "with cut (and crossfade) it should be possible to make building blocks to be
    // assembled in changeable order", "bausteine"; "so we're not cool kids with drag&drop?"). A clip is known by its id: its fields, versions,
    // seed and ticks go with it. What hangs on its place in the list is carried here: how it begins, its sections in Swarm's prompt, and
    // "start with the picture itself" of the first clip. ----------

    /** A clip is running or waiting: nothing is moved or inserted then. */
    busyMaking() {
        return !!(this.proj.run || this.proj.line?.length || this.starting);
    },

    /** The clips that hang together by 'continue' around clip i: [first, last]. They move as one block. */
    chainOf(i, doc) {
        let s = i, e = i;
        while (s > 0 && this.isContinued(s, doc)) {
            s--;
        }
        while (e < doc.clips.length - 1 && this.isContinued(e + 1, doc)) {
            e++;
        }
        return [s, e];
    },

    /** Puts the clips first..last in front of the clip that is at 'gap' now (gap = the number of clips: at the end). Each clip keeps how it
     * begins - cut, or crossfade with its overlap; what lands first begins with nothing, and a clip that was first begins with a cut. No prompt
     * text is rewritten. False = not moved, and why is said. */
    moveClips(first, last, gap) {
        let doc = this.readDoc(), clips = doc.clips, n = clips.length;
        if (this.busyMaking()) {
            this.fail('MoviePanel: not moved: a clip is being made or waiting. Clips can be moved when nothing is running.');
            return false;
        }
        if (gap >= first && gap <= last + 1) {
            return false; // where it is
        }
        if (gap > 0 && gap < n && this.isContinued(gap, doc)) {
            this.fail(`MoviePanel: not moved: Clip ${gap} and Clip ${gap + 1} are joined by continue, nothing can go between them. Set that join to cut or crossfade first.`);
            return false;
        }
        let selected = clips[this.sel]?.id;
        let begins = clips.map((c, i) => i ? { mode: clips[i - 1].boundaryOut || 'cut', overlap: clips[i - 1].boundaryOutOverlap } : null);
        let starts = clips.map((c, i) => this.startsWithPicture(i, doc));
        let order = clips.map((c, i) => i), block = order.splice(first, last - first + 1);
        order.splice(gap > last ? gap - block.length : gap, 0, ...block);
        doc.clips = order.map(old => clips[old]);
        doc.clips.forEach((clip, i) => {
            let next = order[i + 1], b = next === undefined ? null : begins[next];
            clip.boundaryOut = b ? b.mode : 'cut';
            if (b && b.overlap !== undefined) {
                clip.boundaryOutOverlap = b.overlap;
            }
        });
        // the clip texts' sections, the timed windows too, get their clips' new numbers and stand in the new order
        let parts = this.splitPrompt(this.promptInput().value), now = order.map((old, i) => [old, i]).reduce((m, [old, i]) => (m[old] = i, m), {});
        let at = parts.segs.map((s, k) => s.kind == 'videoclip' ? k : -1).filter(k => k >= 0);
        let moved = at.map(k => parts.segs[k]).map((s, k) => ({ s, k, idx: now[s.idx] ?? s.idx })).sort((a, b) => a.idx - b.idx || a.k - b.k);
        moved.forEach((m, k) => {
            m.s.idx = m.idx;
            parts.segs[at[k]] = m.s;
        });
        // "start with the picture itself": kept per project for the first clip, per clip for the others
        order.forEach((old, i) => {
            let id = clips[old].id;
            if (i == 0) {
                this.proj.startPicture = starts[old];
            }
            else if (old == 0 || this.proj.starts?.[id]) {
                (this.proj.starts ??= {})[id] = { on: starts[old], crop: this.proj.starts?.[id]?.crop || null };
            }
        });
        this.writeDoc(doc);
        this.writePrompt(this.joinPrompt(parts));
        this.sel = Math.max(0, doc.clips.findIndex(c => c.id == selected));
        this.closeBig();
        this.markDirty();
        return true;
    },

    /** '+ Insert after Clip N': a new clip behind the chosen one, with that clip's length, settings and LoRAs and no picture. It begins with a
     * cut; the clip after it keeps how it began. */
    async insertClip(template) {
        try {
            let after = this.sel, doc = this.readDoc();
            if (!doc.clips[after]) {
                this.fail('MoviePanel: there is no clip to insert after.');
                return;
            }
            if (this.busyMaking()) {
                this.fail('MoviePanel: not inserted: a clip is being made or waiting. A clip can be inserted when nothing is running.');
                return;
            }
            if (after < doc.clips.length - 1 && this.isContinued(after + 1, doc)) {
                this.fail(`MoviePanel: not inserted: Clip ${after + 1} and Clip ${after + 2} are joined by continue, nothing can go between them. Set that join to cut or crossfade first.`);
                return;
            }
            await this.loadTemplates();
            let base = doc.clips[after], last = doc.clips.length - 1;
            let index = this.addOwnClip(); // at the end, as every new clip
            this.minimaxModel(index);
            this.editDoc(d => {
                let clip = d.clips[index];
                clip.duration = base.duration;
                clip.h3TextEncoder = base.h3TextEncoder || clip.h3TextEncoder;
                clip.stages.forEach((stage, si) => base.stages[si] && Object.assign(stage, JSON.parse(JSON.stringify(base.stages[si])), { id: stage.id }));
                d.clips[last].boundaryOut = 'cut'; // how the new clip begins; nothing came after the last clip until now
            });
            let clip = this.readDoc().clips[index];
            this.proj.fields[clip.id] = this.newFields(template, this.proj.fields[base.id]);
            this.writeClip(index);
            if (index != after + 1) {
                this.moveClips(index, index, after + 1);
            }
            this.sel = after + 1;
            this.markDirty();
            this.render();
        }
        catch (e) {
            this.fail(e.message);
        }
    },

    /** Dragging a clip's card in the list on the left; a chain joined by continue goes as one. The place it would go to is marked on the join
     * row there: green, or red where nothing can go in between. While a clip is running or waiting the cards do not pick up. */
    cardDown(e, card) {
        if (e.button != 0 || e.target.closest('.vsp-x, .vsp-en, button, select, input')) {
            return;
        }
        let doc = this.readDoc(), i = parseInt(card.dataset.clip), startX = e.clientX, startY = e.clientY, drag = null;
        let cards = () => [...this.root.querySelectorAll('.vsp-clip[data-clip]')];
        let clear = () => this.root.querySelectorAll('.vsp-drop, .vsp-nodrop, .vsp-moving').forEach(el => el.classList.remove('vsp-drop', 'vsp-nodrop', 'vsp-moving', 'after'));
        let stop = () => {
            document.removeEventListener('mousemove', move);
            document.removeEventListener('mouseup', up);
        };
        let move = ev => {
            if (!drag) {
                if (Math.abs(ev.clientX - startX) < 6 && Math.abs(ev.clientY - startY) < 6) {
                    return;
                }
                if (this.busyMaking() || doc.clips.length < 2) {
                    stop();
                    return;
                }
                let [first, last] = this.chainOf(i, doc);
                drag = { first, last, gap: null };
                this.root.classList.add('vsp-dragging');
                window.getSelection()?.removeAllRanges();
            }
            let list = cards(), gap = list.findIndex(c => {
                let r = c.getBoundingClientRect();
                return ev.clientY < r.top + r.height / 2;
            });
            gap = gap < 0 ? list.length : gap;
            clear();
            list.slice(drag.first, drag.last + 1).forEach(c => c.classList.add('vsp-moving'));
            drag.gap = gap;
            if (gap >= drag.first && gap <= drag.last + 1) {
                return; // where it is: nothing to mark
            }
            let ok = !(gap > 0 && gap < list.length && this.isContinued(gap, doc));
            // the join row above the clip it would go in front of; at the very top and bottom the card's own edge
            let row = gap > 0 && gap < list.length ? this.root.querySelector(`.vsp-join [data-join="${gap - 1}"]`)?.closest('.vsp-join') : null;
            let mark = row || list[Math.min(gap, list.length - 1)];
            mark.classList.add(ok ? 'vsp-drop' : 'vsp-nodrop');
            mark.classList.toggle('after', !row && gap == list.length);
        };
        let up = () => {
            stop();
            if (!drag) {
                return; // a click: it chooses the clip
            }
            clear();
            this.root.classList.remove('vsp-dragging');
            this.dragged = true; // the click that follows the mouse button is not a choice of a clip
            setTimeout(() => this.dragged = false, 0);
            if (drag.gap !== null) {
                this.moveClips(drag.first, drag.last, drag.gap);
            }
            this.render(true);
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
    },

    /** Why the picked version of clip i no longer fits what comes before it, or null. A 'continue' is made from one certain version of the clip before. */
    outdated(i, doc) {
        let v = this.picked(doc.clips[i].id);
        if (!v) {
            return null;
        }
        let { join, lock } = this.joinOf(i, doc), from = v.info.from;
        if (v.info.video && join == 'continue') {
            return `is a finished video and cannot continue Clip ${i}, set the join to cut or crossfade`;
        }
        if (join != 'continue') {
            return from ? `was made to continue Clip ${i}, now the join is a ${join}` : null;
        }
        if (!from) {
            return `was not made to continue Clip ${i}`;
        }
        let before = doc.clips[i - 1], t = this.takesOf(before.id);
        if (from.key != t.key || from.version != t.pick) {
            return from.key == t.key ? `continues ${this.shortName(from.version)} of Clip ${i}, not ${t.pick ? this.shortName(t.pick) : 'a finished version'}` : 'continues another clip';
        }
        if (from.lock != lock) {
            return `was made with ${from.lock} overlapping frames, now it is ${lock}`;
        }
        return this.outdated(i - 1, doc) ? `Clip ${i} is outdated` : null;
    },

    clipState(i, doc) {
        let id = doc.clips[i].id, run = this.proj.run, waiting = this.isWaiting(id) ? ' · waiting' : '';
        if (run?.clip == id) {
            return `<span class="vsp-running">${this.version(id, run.version)?.started ? 'running' : 'starting'} ${this.shortName(run.version)}…</span>${waiting}`;
        }
        if (this.versionsOf(id) === null) {
            return '…';
        }
        let why = this.outdated(i, doc);
        return (why ? `<span class="vsp-old" title="${this.esc(why)}">⚠ outdated</span>` : this.picked(id) ? 'ready' : 'not made yet') + (waiting && `<span class="vsp-running">${waiting}</span>`);
    },

    // ---------- drawing ----------

    /** The lower part of a clip's card in the left column. */
    cardVersion(clip, i, doc) {
        let v = this.picked(clip.id), video = VSWorkflow.isVideo(clip), done = (this.versionsOf(clip.id) || []).filter(x => x.done);
        let nopic = !video && this.isContinued(i, doc) && !this.clipHasPicture(clip); // a continuing clip made without picture drifts away from the reference
        // the picture on a card is the END of its version in the film (owner 2026-12-26: "column 1 shows the ref pic on every card, that is quite
        // bad ... they need the end pic of the clip as soon as available"); a clip without finished version has an empty frame
        return `<div class="vsp-cardv">${v ? `<img data-end="${i}" alt="" draggable="false" title="The end of ${this.shortName(v.version)}, the version in the film">` : '<span class="vsp-noend"></span>'}<div>${v ? `<div>${this.shortName(v.version)} · ${done.length} kept</div>` : ''}<div>${this.clipState(i, doc)}</div>${nopic ? `<div class="vsp-amber" title="Clip ${i + 1} continues Clip ${i} and has no reference picture. 'Copy from Clip ${i}' under References adds the pictures of Clip ${i}">no reference picture</div>` : ''}</div>${video || clip.skipped ? '' : this.enabledHtml(clip)}`
            + `<button class="vsp-btn small" data-redo="${i}" title="${video ? 'Takes its source video as this clip' : v ? 'Makes one more version from what this clip\'s fields show' : 'Makes this clip'}">${video ? 'Use' : v ? 'Redo' : 'Make'}</button></div>`;
    },

    /** The row of versions above the prompt. */
    takesRow(clip, i, doc) {
        let t = this.takesOf(clip.id), versions = this.versionsOf(clip.id);
        if (versions === null) {
            return `<div class="vsp-hint">reading the kept versions…</div>`;
        }
        let run = this.isRunning(clip.id) ? this.proj.run : null;
        let chips = versions.map(v => {
            let running = run?.version == v.version, pick = t.pick == v.version && v.done;
            let under = running ? 'running…' : v.info?.video ? 'finished video' : v.done && v.info?.sound_of ? `sound of ${this.shortName(v.info.sound_of)}` : v.done ? (v.minutes === undefined ? '' : `${v.minutes} min`) : 'stopped';
            return `<div class="vsp-take${t.view == v.version ? ' on' : ''}${running ? ' runs' : ''}${pick ? ' film' : ''}" data-take="${v.version}" title="${v.done ? 'Shows its prompt and settings, and makes it the version that goes into the film (✓)' : 'Shows its prompt and settings'}">${v.done ? `<span class="vsp-x play" data-playversion="${v.version}" title="Plays it, over the settings on the right">▶</span>` : ''}${v.done && v.kept !== false && !v.info?.video && !running ? `<span class="vsp-x snd" data-resound="${v.version}" title="New sound only: this version's picture stays exactly as it is and only its sound is made again, from the Sound and Music fields as they are now. The result is a new version; this one stays.">♪</span>` : ''}${running ? '' : `<span class="vsp-x" data-delversion="${v.version}" title="Delete this version">✕</span>`}`
                + (v.still ? `<img data-pic="${this.esc(v.folder)}\\still.jpg" alt="">` : '<div class="noimg"></div>') + `<div>${this.shortName(v.version)}</div><small>${under}</small>`
                // owner 2026-12-25: "that i did not SEE that is the next change" - the ✓ was one small sign after the name
                + `<span class="vsp-infilm${pick ? '' : ' off'}">✓ in the film</span></div>`;
        });
        if (versions.length || t.drafts.length > 1) {
            chips.push(...t.drafts.map((d, n) => `<div class="vsp-take next${t.view == d.id ? ' on' : ''}" data-take="${d.id}" title="Prepared, not made yet"><span class="vsp-x" data-deldraft="${d.id}" title="Throw this one away">✕</span>`
                + `<div class="noimg"></div><div>next${n ? ` ${n + 1}` : ''}</div><small>not made</small></div>`));
        }
        let why = this.outdated(i, doc), film = this.picked(clip.id)?.info, pencil = run && t.view == run.version;
        return (chips.length ? `<div class="vsp-takes">${chips.join('')}</div>` : '')
            + (why ? `<div class="vsp-warn">⚠ ${this.shortName(t.pick)} ${film.video ? '' : 'is outdated: '}${this.esc(why)}.</div>` : '')
            + (film?.video ? `<div class="vsp-hint">${this.shortName(t.pick)} ✓ ${this.esc(this.videoLine(film, doc))}</div>` : '')
            + `<div class="vsp-takeact"><button class="vsp-btn em" data-redo="${i}">${VSWorkflow.isVideo(clip) ? 'Use this video' : versions.some(v => v.done) ? 'Redo this clip' : 'Make this clip'}</button>${VSWorkflow.isVideo(clip) ? '' : this.seedHtml(clip.id) + this.approveHtml(clip)}`
            + (pencil ? `<button class="vsp-btn" data-pencil="1" title="Prepare the next prompt while this one is running">✎</button><span class="vsp-soft">${this.shortName(run.version)} is running; a change here becomes a [next] and does not touch it</span>` : '')
            + (run && !pencil && !this.isVersion(t.view) ? `<span class="vsp-amber">✎ next prompt, ${this.shortName(run.version)} is running</span>` : '') + `</div>`
            + (this.windowOf(clip) ? '<div data-livespot="1"></div>' : '');
    },

    // ---------- the moving preview of the running clip (owner 2026-12-24: "i want a preview the size of swarm's in the panel, the going back and
    // forth is a bit ppintless", "make it open between those", then "leave the window in which the preview plays
    // OPEN, just change to finished clip", 2026-12-26) ----------

    /** Swarm hands every progress message and result to internalHandleData; the first message of a run carries its info, and so which kept clip it is. */
    hookLive() {
        let original = mainGenHandler.internalHandleData, panel = this;
        mainGenHandler.internalHandleData = function(data, ...rest) {
            let result = original.call(this, data, ...rest);
            panel.liveData(data);
            return result;
        };
        // Swarm's Interrupt, whichever button asks for it (the panel's Stop or Swarm's own): the running clip is marked as
        // stopped by hand, so that what waits behind it still starts (owner 2026-12-25, "queue": a stop had dropped the line)
        let interrupt = mainGenHandler.doInterrupt;
        mainGenHandler.doInterrupt = function(...args) {
            panel.stopAsked();
            return interrupt.apply(this, args);
        };
    },

    stopAsked() {
        let run = this.proj?.run;
        if (run) {
            run.stopped = true;
            this.saveProj();
        }
    },

    liveData(data) {
        let p = data.gen_progress, film = this.filmRun;
        if (p && film && (film.request ? film.request == p.request_id : `${p.metadata || ''}`.includes('"movie_film"'))) {
            film.request = p.request_id;
            film.now = p.current_percent ?? film.now;
            film.preview = p.preview || film.preview;
            this.showFilmState();
        }
        if (p) {
            let kept = this.keptOf(p.metadata)?.join('/');
            if (kept) {
                this.live = { kept, request: p.request_id, el: this.liveBox() };
                this.showLive();
            }
            if (!this.live || this.live.request != p.request_id) {
                return;
            }
            let img = this.live.el.querySelector('img');
            if (p.preview) {
                img.src = p.preview;
                this.live.el.classList.add('has');
            }
            if (p.overall_percent !== undefined) {
                this.live.el.querySelector('.all').style.width = `${p.overall_percent * 100}%`;
                this.live.el.querySelector('.now').style.width = `${(p.current_percent || 0) * 100}%`;
            }
        }
        else if (typeof data.image == 'string' && !data.image.startsWith('data:') && `${data.metadata || ''}`.includes('"film_clips"') && !`${data.metadata}`.includes('"movie_clip"')) {
            this.filmDone(data.image, data.metadata);
        }
        else if (data.image && this.live && this.live.request == data.request_id) {
            this.watchRun(); // else the version is shown as finished only at the next look
        }
    },

    /** Make film has finished (owner 2026-12-25: "the panel does not display the finished movie, instead it shoves me into swarm"): a button
     * "Finished film" comes up beside Make film. Nothing opens by itself: the film may be done minutes later, in the middle of typing. */
    filmDone(src, metadata) {
        this.listFilm(this.filmRun, src, metadata);
        this.filmRun = null;
        this.doneFilm = { proj: this.proj, src, metadata };
        this.render(true);
    },

    /** Make film was sent to Swarm (owner 2026-12-25: "there is no indication that make film is actually doing something"): from now until
     * the film is saved, the panel's top row says so beside Make film, with how far it is. If Swarm has nothing left and no film came, the
     * line says that it ended without one; Swarm's own message says why. */
    filmStarted() {
        let film = this.filmRun = { proj: this.proj, now: 0, idle: 0 };
        this.doneFilm = null;
        let look = async () => {
            if (this.filmRun !== film) {
                return;
            }
            try {
                let s = (await this.request('GetCurrentStatus', {})).status;
                film.idle = s.waiting_gens + s.loading_models + s.waiting_backends + s.live_gens > 0 ? 0 : film.idle + 1;
            }
            catch (e) {
                film.idle++;
            }
            if (this.filmRun !== film) {
                return;
            }
            if (film.idle >= 3) {
                this.filmRun = null;
                this.filmFailed = { proj: film.proj };
                this.render();
                return;
            }
            setTimeout(look, 2000);
        };
        this.filmFailed = null;
        this.showFilmState();
        setTimeout(look, 2000);
    },

    filmStateText() {
        let film = this.filmRun?.proj === this.proj && this.filmRun;
        if (film) {
            // the join's own number (frames written of all frames), not Swarm's overall one: that counts the job's steps, each as done
            // when it starts, and a join is many tiny steps and one that does all the work (owner 2026-12-25: "the progress percent on
            // join film start with 95%")
            return film.request ? `Film is being joined… ${Math.round((film.now || 0) * 100)} %` : 'Film: sent to Swarm, waiting for its turn…';
        }
        return this.filmFailed?.proj === this.proj ? 'Film: ended without a film - see Swarm\'s message' : '';
    },

    /** The film's strip under the top row (owner 2026-12-25: "i don't see it happen, unless i close the panel / can you mirror it into the
     * panel?"): how far the joining is - one bar, Swarm's preview if it sends one - and the line of text. Always the
     * same element, put back after every redraw, so it goes on moving. */
    showFilmState() {
        let spot = this.root?.querySelector('[data-filmspot]');
        if (!spot) {
            return;
        }
        let film = this.filmRun?.proj === this.proj && this.filmRun, text = this.filmStateText();
        if (!text) {
            spot.replaceChildren();
            return;
        }
        if (!this.filmEl) {
            this.filmEl = document.createElement('div');
            this.filmEl.className = 'vsp-filmrow';
            this.filmEl.innerHTML = '<div class="line"></div><div class="bars"><div class="all"></div></div><img alt="">';
        }
        let el = this.filmEl, img = el.querySelector('img');
        el.querySelector('.line').textContent = text;
        el.classList.toggle('runs', !!film);
        el.querySelector('.all').style.width = `${(film?.now || 0) * 100}%`;
        if (film?.preview && img.getAttribute('src') != film.preview) {
            img.src = film.preview;
        }
        el.classList.toggle('has', !!film?.preview);
        if (!spot.contains(el)) {
            spot.replaceChildren(el);
        }
    },

    /** The saved film in Swarm's own full view, over the panel: with Swarm's buttons under it, its Star among them (owner 2026-12-25, about
     * my own viewer without them: "the buttons would have been good", "starring in panel very much wanted"). Swarm's star COPIES the file
     * into its Starred folder (owner: "it most emphatically does not" move it, "it COPIES"); the film stays where it was saved. Whether it
     * is starred = whether that copy is there. */
    async showDoneFilm() {
        let done = this.doneFilm?.proj === this.proj && this.doneFilm;
        if (!done) {
            return;
        }
        try {
            // Swarm answers HEAD with 405: asked that way, every finished film was reported as gone
            let star = this.starredUrl(done.src), src = await this.filmSrc(done);
            let meta = JSON.parse(done.metadata || '{}');
            meta.is_starred = !!star && await this.fileThere(star);
            this.closeBig();
            imageFullView.showImage(src, JSON.stringify(meta));
        }
        catch (e) {
            this.fail(`MoviePanel: the finished film could not be shown: ${e.message}`);
        }
    },

    // ---------- the films of the project, column 4 (owner 2026-12-26: "column 3 has open space to the right of it, and the only thing needed is
    // well-organized access to finished movies and/or the clips for them. identified by labels. starrable there or when opened at real size in
    // a lightbox"; in the order of the left column, oldest on top; a film is a card, clips are only inside an opened card and have no star) ----------

    /** Is the file at this address there? Swarm refuses HEAD (405), so it is asked for and dropped as soon as it answers. */
    async fileThere(url) {
        let stop = new AbortController();
        try {
            return (await fetch(url, { signal: stop.signal })).ok;
        }
        catch (e) {
            return false;
        }
        finally {
            stop.abort();
        }
    },

    /** Where Swarm's star keeps a film: the same path under Starred. */
    starredUrl(src) {
        let m = `${src}`.match(/^(.*?View\/[^\/]+\/)(.*)$/);
        return m && !m[2].startsWith('Starred/') ? `${m[1]}Starred/${m[2]}` : null;
    },

    /** Where a film is now and whether it is starred, asked once (again after its star was clicked or it was opened in Swarm's view). Three
     * places, in this order: where it was saved (raw), Swarm's Starred copy, and the archive (owner 2026-12-26: "monthly archiving of files
     * on both pcs / backup of month's starred and raw, starred stays, raw goes"; the archive keeps the same paths under its own folder, set
     * in the Toolbox's Setup). An archived film is starred when the archive has its Starred copy: the star goes into the archive with it. */
    filmPlace(film) {
        this.places = this.places || {};
        return this.places[film.id] ??= (async () => {
            let star = this.starredUrl(film.src), there = await this.fileThere(film.src), starred = !!star && await this.fileThere(star);
            if (there || starred) {
                return { src: there ? film.src : star, starred };
            }
            let path = `${getImageFullSrc(film.src) || ''}`;
            try {
                path = decodeURIComponent(path);
            }
            catch (e) {
                // a name with a % of its own: it is the path as it is
            }
            let d = await this.request('VSPanelFilmArchive', { path });
            if (d.raw || d.starred) {
                return { archive: d.raw || d.starred, starred: !!d.starred };
            }
            return { gone: `${path} is not in Swarm's output folder any more, and ${d.folder ? `not in the film archive folder ${d.folder} either` : 'no film archive folder is set (Toolbox Setup, Movie Panel)'}` };
        })();
    },

    /** Is the film starred. */
    filmStarred(film) {
        return this.filmPlace(film).then(p => !!p.starred);
    },

    filmVersion(c) {
        return this.versionsFilm == this.proj.film ? (this.versions?.[c.key] || []).find(v => v.version == c.version && v.done && v.info) : null;
    },

    filmTime(ms) {
        let d = new Date(ms), two = n => `${n}`.padStart(2, '0');
        return ms ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}` : 'date unknown';
    },

    filmsHtml() {
        let films = this.proj.films || [];
        if (!films.length) {
            return '<div class="vsp-hint">No film yet. A film made with Make film is listed here.</div>';
        }
        return films.map(f => {
            let open = !!this.folds[`film_${f.id}`], n = f.clips?.length || 0;
            let tiles = open ? `<div class="vsp-ftiles">${(f.clips || []).map((c, i) => `<div class="vsp-ftile" data-filmclip="${f.id}/${i}" title="Clip ${i + 1}, ${this.shortName(c.version)}, as it is in this film. Click to play it"><img data-ftile="${f.id}/${i}" alt="" draggable="false"><small>Clip ${i + 1} · ${this.shortName(c.version)}</small></div>`).join('')}</div>` : '';
            return `<div class="vsp-filmcard" data-film="${f.id}"><div class="fc"><span class="arrow" data-filmopen="${f.id}" title="${open ? 'Hides' : 'Shows'} the clips this film was made from">${open ? '▾' : '▸'}</span>`
                + `<img data-filmstill="${f.id}" alt="" draggable="false" title="Opens the film at its real size"><div class="ft"><input type="text" data-filmlabel="${f.id}" value="${this.esc(f.label || '')}" placeholder="label…" spellcheck="false">`
                + `<small>Film · ${this.filmTime(f.time)}${f.length ? ` · ${this.esc(f.length)}` : ''}${n ? ` · ${n == 1 ? 'Clip 1' : `Clips 1–${n}`}` : ''}<span data-filmplace="${f.id}"></span></small></div>`
                + `<span class="vsp-fstar" data-filmstar="${f.id}" title="Star, as Swarm's own: the film is kept in its Starred folder">☆</span></div>${tiles}</div>`;
        }).join('');
    },

    /** The pictures and stars of the film cards, after a redraw. */
    wireFilms(root) {
        let films = this.proj.films || [], film = id => films.find(f => f.id == id);
        let end = (img, c) => {
            let v = c && this.filmVersion(c);
            if (v) {
                this.endPicture(null, v, c.key).then(src => img.src = src, e => img.alt = e.message);
            }
            else {
                img.alt = c ? 'gone' : '';
            }
        };
        root.querySelectorAll('img[data-filmstill]').forEach(img => {
            let f = film(img.dataset.filmstill);
            end(img, f?.clips?.[f.clips.length - 1]); // the film's last picture
        });
        root.querySelectorAll('img[data-ftile]').forEach(img => {
            let [id, i] = img.dataset.ftile.split('/');
            end(img, film(id)?.clips?.[parseInt(i)]);
        });
        root.querySelectorAll('[data-filmstar]').forEach(star => {
            let f = film(star.dataset.filmstar);
            let place = root.querySelector(`[data-filmplace="${star.dataset.filmstar}"]`);
            f && this.filmPlace(f).then(p => {
                star.textContent = p.starred ? '★' : '☆';
                star.classList.toggle('on', !!p.starred);
                if (p.archive) {
                    star.title = `This film is in the archive, with the star it had when it was archived. Swarm's star only works on films in its output folder.`;
                    place && (place.textContent = ' · archived');
                    place && (place.title = p.archive);
                }
            }, e => this.fail(`MoviePanel: where a film is now could not be asked: ${e.message}`));
        });
    },

    /** The films of this project that were made before the panel kept a list (owner 2026-12-26: "NO way to reconstruct for saved projects?",
     * "By itself on open", "a bog standard FILE search gives you the seeds from the jsons"). A film's info file says, per clip, the seed it
     * was made with (or the finished video it took) and the prompt; the project's kept versions say the same. A film whose clips are ALL
     * versions of this project is one of its films. Looked for once when a project's versions are first there, by our own call on Swarm's
     * PC: it reads the info files of the day folders from the project's first clip on and writes nothing (never Swarm's own listing: slow,
     * and it changed the dates of the folders it looked at). Nothing is written here either: the found films are in the list, and in the
     * project's file at its next save. */
    async findFilms() {
        let proj = this.proj, film = proj.film;
        if (!film || this.versionsFilm != film) {
            return;
        }
        try {
            let list = await this.request('VSPanelFilmSearch', { film });
            if (proj !== this.proj || this.versionsFilm != film) {
                return;
            }
            let all = Object.entries(this.versions || {}).flatMap(([key, vs]) => vs.filter(v => v.done && v.info?.made).map(v => ({ key, v })));
            let order = this.filmClips(this.readDoc()).map(c => this.takesOf(c.id).key);
            let plain = src => `${src}`.replace(/^Starred\//, ''), have = new Set((proj.films || []).map(f => plain(getImageFullSrc(f.src) || '')));
            let found = [];
            for (let file of list.films || []) {
                if (have.has(plain(file.src))) {
                    continue;
                }
                let data;
                try {
                    data = JSON.parse(file.metadata);
                }
                catch (e) {
                    continue; // an info file that cannot be read: not one of the panel's films
                }
                let lines = data.sui_extra_data?.film_clips, prompt = `${data.sui_image_params?.prompt || ''}`;
                if (!Array.isArray(lines) || !lines.length) {
                    continue;
                }
                let frames = 0, clips = lines.map((line, k) => {
                    // "Clip 2: continue 39 frames, 243 frames, ...": the clip's own frames, less the ones it shares with the clip before
                    frames += parseInt(`${line}`.replace(/^Clip \d+[^,]*, /, '').match(/(\d+) frames/)?.[1] || 0) - parseInt(`${line}`.match(/^Clip \d+: \S+ (\d+) frames/)?.[1] || 0);
                    let seed = `${line}`.match(/, seed (-?\d+)/)?.[1], video = `${line}`.match(/, finished video (.*?), \d+ frames/)?.[1];
                    let fits = all.filter(({ v }) => video !== undefined ? v.info.video && v.info.made.video == video : !v.info.video && `${v.info.made.seed}` == seed);
                    // the same seed twice: the one whose prompt is in the film, then the clip at this place in the film, then the newest
                    let score = x => (x.v.info.made.text && prompt.includes(x.v.info.made.text) ? 4 : 0) + (order[k] == x.key ? 2 : 0);
                    fits.sort((a, b) => score(b) - score(a) || (a.v.version < b.v.version ? 1 : -1));
                    return fits[0] && { key: fits[0].key, version: fits[0].v.version };
                });
                if (clips.some(c => !c)) {
                    continue; // a film of another project, or of versions that are gone
                }
                have.add(plain(file.src));
                found.push({ id: this.newKey('m'), src: `${getImageOutPrefix()}/${plain(file.src)}`, metadata: file.metadata, clips, label: '', time: file.time || 0, length: frames ? `${this.tenth(frames / VSWorkflow.FPS)} s` : '' });
            }
            if (found.length) {
                proj.films = (proj.films || []).concat(found).sort((a, b) => (a.time || 0) - (b.time || 0));
                this.saveProj();
                this.render(true);
            }
        }
        catch (e) {
            this.fail(`MoviePanel: earlier films of this project could not be looked for: ${e.message}`);
        }
    },

    /** A film's address as it is now: where it was saved, or in Starred if Swarm's star took it there. */
    async filmSrc(f) {
        let star = this.starredUrl(f.src);
        if (await this.fileThere(f.src)) {
            return f.src;
        }
        if (star && await this.fileThere(star)) {
            return star;
        }
        throw new Error(`${decodeURIComponent(f.src)} is not there any more`);
    },

    /** An archived film at its real size, in the panel's own view: Swarm's view only shows files of its output folder. */
    async playArchived(f, path) {
        this.closeBig();
        let el = document.createElement('div');
        el.className = 'vsp-big';
        el.innerHTML = `<div class="bh"><span>${f.label ? `${this.esc(f.label)} · ` : ''}Film · ${this.filmTime(f.time)} · archived · ${this.esc(path)}</span></div>`
            + `<div class="bm"><video controls></video><div class="vsp-wait">reading the film from the archive…</div></div>`;
        let big = this.big = { el, proj: this.proj, urls: [] };
        let video = el.querySelector('video'), wait = el.querySelector('.vsp-wait');
        el.addEventListener('mousedown', e => e.target.tagName != 'VIDEO' && e.preventDefault());
        this.lightbox(el);
        try {
            let url = await this.blobUrl(path);
            if (this.big !== big) {
                URL.revokeObjectURL(url);
                return;
            }
            big.urls = [url];
            wait.remove();
            video.muted = !!this.proj.noSound;
            video.src = url;
            video.play().catch(() => {}); // the browser wants a click first: the controls are there
        }
        catch (e) {
            wait.remove();
            this.fail(`MoviePanel: the archived film could not be played: ${e.message}`);
        }
    },

    /** A film at its real size: Swarm's own full view over the panel, with Swarm's buttons under it, its Star among them. */
    async showFilm(id) {
        let f = (this.proj.films || []).find(x => x.id == id);
        if (!f) {
            return;
        }
        try {
            delete this.places?.[f.id];
            let place = await this.filmPlace(f), meta = JSON.parse(f.metadata || '{}');
            if (place.gone) {
                throw new Error(place.gone);
            }
            if (place.archive) {
                this.render(true);
                await this.playArchived(f, place.archive);
                return;
            }
            let src = place.src;
            meta.is_starred = place.starred;
            this.closeBig();
            imageFullView.showImage(src, JSON.stringify(meta));
            // the star may be clicked in that view: the card asks again when the view is closed
            let look = setInterval(() => {
                if (!imageFullView.isOpen()) {
                    clearInterval(look);
                    delete this.places?.[f.id];
                    this.render(true);
                }
            }, 500);
        }
        catch (e) {
            this.fail(`MoviePanel: the film could not be shown: ${e.message}`);
        }
    },

    /** The star on a film's card: Swarm's own star call for that file. */
    async starFilm(id) {
        let f = (this.proj.films || []).find(x => x.id == id);
        if (!f) {
            return;
        }
        try {
            delete this.places?.[f.id];
            let place = await this.filmPlace(f);
            if (place.gone) {
                throw new Error(place.gone);
            }
            if (place.archive) {
                this.render(true);
                throw new Error(`the film is in the archive (${place.archive}), ${place.starred ? 'starred' : 'not starred'} as it was when it was archived. Swarm's star only works on films in its output folder`);
            }
            await this.request('ToggleImageStarred', { path: getImageFullSrc(place.src) });
            delete this.places[f.id];
            this.render(true);
        }
        catch (e) {
            this.fail(`MoviePanel: the film's star was not changed: ${e.message}`);
        }
    },

    /** A clip tile in an opened film: plays that version large. */
    playFilmClip(id, i) {
        let c = (this.proj.films || []).find(x => x.id == id)?.clips?.[i], v = c && this.filmVersion(c);
        let at = c ? this.readDoc().clips.findIndex(clip => this.takesOf(clip.id).key == c.key) : -1;
        if (!v || at < 0) {
            this.fail(`MoviePanel: ${c ? this.shortName(c.version) : 'that version'} of that clip is not there any more.`);
            return;
        }
        this.playVersion(at, v);
    },

    /** The label typed on a film's card. A saved project stays saved: the label is written into its file. */
    labelFilm(id, text) {
        let f = (this.proj.films || []).find(x => x.id == id), was = this.proj.dirty;
        if (f) {
            f.label = text;
            this.runChanged(was);
        }
    },

    /** Make film has finished: the film joins the project's films, with the versions it was made from. */
    listFilm(run, src, metadata) {
        if (!`${metadata || ''}`.includes('"movie_film"')) {
            return;
        }
        if (run && run.proj !== this.proj) {
            this.fail(`MoviePanel: a film was finished for the project that was open before; it is in Swarm's output and not in this project's list.`);
            return;
        }
        let proj = this.proj, was = proj.dirty, record = run?.record || {};
        (proj.films ??= []).push({ id: this.newKey('m'), time: Date.now(), src, metadata: `${metadata || ''}`, clips: record.clips || [], length: record.length || '', label: '' });
        this.runChanged(was);
    },

    liveBox() {
        let el = document.createElement('div');
        el.className = 'vsp-live';
        el.innerHTML = `<div class="bars"><div class="all"></div><div class="now"></div></div><img alt=""><div class="vsp-hint">no preview yet</div>`
            + `<button class="vsp-btn small" data-livestop="1" title="Stops it, as Swarm's own Stop does. What is waiting does not start then.">Stop</button>`;
        let img = el.querySelector('img');
        img.onload = () => {
            // never bigger than Swarm shows it: 8 times the preview's own size, or what fits its centre
            img.style.maxWidth = this.windowWidth(img.naturalWidth * 8, img.naturalHeight * 8);
        };
        return el;
    },

    /** What the window under the versions shows: the selected version of the selected clip - its finished clip, or its preview while it
     * is running (owner 2026-12-26, after a waiting gen of the same clip had taken the finished one out of it: "the windows shows whatever
     * i clip select, easy as that", "a clip, or a preview"). A [next] is neither: with it the window keeps what it shows of this clip,
     * else the clip's running version, else the version the [next] was made from. null = nothing to show. */
    windowOf(clip) {
        let t = this.takesOf(clip.id), run = this.isRunning(clip.id) ? this.proj.run : null, name = t.view;
        if (!this.isVersion(name)) {
            let shown = this.shown?.proj === this.proj && this.shown.clip == clip.id && this.version(clip.id, this.shown.version) ? this.shown.version : null;
            name = shown || run?.version || t.drafts.find(d => d.id == name)?.from;
        }
        if (run && name == run.version) {
            return { live: true, version: name };
        }
        let v = name && this.version(clip.id, name);
        return v?.done && v.kept !== false && v.info && v.folder ? { version: name, v } : null;
    },

    /** Puts the window's content into its place in the freshly drawn panel: always the same element, so a preview goes on moving and a clip
     * that is being watched plays on. */
    showLive() {
        let run = this.proj.run, spot = this.root?.querySelector('[data-livespot]');
        let clip = this.readDoc().clips[this.sel], w = clip && spot && this.windowOf(clip);
        if (!w) {
            this.dropShown();
            return;
        }
        if (w.live) {
            this.dropShown();
            if (this.live?.kept == `${this.proj.film}/${run.key}/${run.version}` && !spot.contains(this.live.el)) {
                spot.appendChild(this.live.el);
            }
            return;
        }
        let box = this.shownBox(clip.id, w.v);
        spot.contains(box.el) || spot.appendChild(box.el);
    },

    /** The finished clip in the window is taken away: it stops, a clip would go on playing unseen. */
    dropShown() {
        let box = this.shown;
        if (!box) {
            return;
        }
        this.shown = null;
        box.el.querySelectorAll('video').forEach(v => v.pause());
        box.url && URL.revokeObjectURL(box.url);
        box.el.remove();
    },

    /** The window's box with a finished version: the one that is there, or a new one. */
    shownBox(clipId, v) {
        let box = this.shown;
        if (box && box.proj === this.proj && box.clip == clipId && box.version == v.version) {
            return box;
        }
        this.dropShown();
        let el = document.createElement('div');
        el.className = 'vsp-live';
        el.innerHTML = `<div class="vsp-hint">reading ${this.shortName(v.version)}…</div>`;
        box = this.shown = { proj: this.proj, clip: clipId, version: v.version, el };
        this.fillShown(box, v, null);
        return box;
    },

    /** Never bigger than Swarm shows it: its own size, or what fits Swarm's centre. */
    windowWidth(width, height) {
        let room = document.getElementById('current_image');
        if (room?.clientWidth && room.offsetHeight && height) {
            width = Math.min(width, room.clientWidth, room.offsetHeight * width / height);
        }
        return `min(100%, ${Math.round(width)}px)`;
    },

    /** Reads the version's clip into the box. It stands still until play is clicked. What the box shows until then stays. */
    async fillShown(box, v, maxWidth) {
        try {
            let url = await this.blobUrl(`${v.folder}\\clip.mp4`);
            if (this.shown !== box) {
                URL.revokeObjectURL(url);
                return;
            }
            box.url = url;
            let video = document.createElement('video');
            video.controls = true;
            video.preload = 'auto';
            video.muted = !!this.proj.noSound;
            video.addEventListener('loadeddata', () => {
                video.style.maxWidth = maxWidth || this.windowWidth(video.videoWidth, video.videoHeight);
                if (v.info.video && v.info.made.length < v.info.frames) { // a source video: the part that is used
                    video.currentTime = v.info.made.first / VSWorkflow.FPS;
                }
                box.el.replaceChildren(video);
            }, { once: true });
            video.addEventListener('error', () => this.shown === box && this.fail(`MoviePanel: the finished clip ${this.shortName(v.version)} could not be shown.`), { once: true });
            video.src = url;
        }
        catch (e) {
            this.fail(`MoviePanel: the finished clip ${this.shortName(v.version)} could not be shown: ${e.message}`);
        }
    },

    /** The run is over. If the window shows it, its preview box changes to the finished clip, in the same place and size; the last preview
     * stays until the clip can be shown. */
    finishLive(run, v) {
        let live = this.live;
        if (live?.kept != `${this.proj.film}/${run.key}/${run.version}`) {
            return;
        }
        this.live = null;
        if (!v || !this.root?.contains(live.el)) {
            live.el.remove();
            return;
        }
        this.dropShown();
        live.el.querySelector('button')?.remove();
        let box = this.shown = { proj: this.proj, clip: run.clip, version: v.version, el: live.el };
        this.fillShown(box, v, live.el.querySelector('img')?.style.maxWidth);
    },

    liveStop(button) {
        button.disabled = true;
        button.textContent = 'stopping…';
        mainGenHandler.doInterrupt();
    },

    /** What a finished video is, and what of it does not fit the film. */
    videoLine(info, doc) {
        let { size } = this.filmSize(doc);
        return `is a finished video: ${info.made.video}, ${info.made.length} frames (${(info.made.length / VSWorkflow.FPS).toFixed(1)} s${info.made.length < info.frames ? ` of ${(info.frames / VSWorkflow.FPS).toFixed(1)}, from ${(info.made.first / VSWorkflow.FPS).toFixed(1)} s` : ''}), ${info.width} × ${info.height}`
            + (Math.abs(info.fps - VSWorkflow.FPS) > 0.05 ? `. It has ${info.fps} frames per second, the film ${VSWorkflow.FPS}: frames are repeated or left out` : '')
            + (info.width != size.width || info.height != size.height ? `. The project is ${size.width} × ${size.height}: set it to the video's size, else the clips do not go together` : '');
    },

    /** Marks what was changed in a [next]. No frame around the whole prompt and settings any more (owner 2026-12-26: "it still yellows BOTH
     * panels on ONE change in ONE panel", "JUST THAT CHANGE"). The fields of the running version are not locked any more
     * (owner 2026-12-25: "locking down the settings during a run backfires now - i can't change the pic and queue another run with
     * unchanged prompt"): the run has its whole workflow already, and a change in a shown version becomes a [next] like everywhere. */
    markFields(doc) {
        try {
            this.markChanged(doc);
        }
        catch (e) {
            this.fail(`MoviePanel: the changed fields could not be marked: ${e.message}`);
        }
    },

    /** The version a [next] is compared with: the one it was made from; for a [next] from before that was noted, or whose version is gone, the
     * one with the tick, else the newest. Null = there is none. */
    baseOf(clipId) {
        let t = this.takesOf(clipId), draft = t.drafts.find(d => d.id == t.view), list = this.versionsOf(clipId) || [];
        let has = name => name && list.find(v => v.version == name && v.info?.snap);
        return this.isVersion(t.view) ? null : has(draft?.from) || has(draft?.pencil) || has(t.pick) || list.filter(v => v.info?.snap).pop() || null;
    },

    /** Owner 2026-12-25: "the yellow ones for a changed data gen - could that be kept, but flash only the CHANGED fields? (i fucked up and
     * changed something in the wrong clip, and then searched for what did change?????". In a [next], every field that differs from the version
     * it is compared with (baseOf) gets a yellow edge, steady; a FOLDED section with such a field gets a yellow name, since the field is hidden; what was taken away (a LoRA, a picture, a stage) is named in a yellow line, since there is no field left to mark. */
    markChanged(doc) {
        let own = [...this.root.querySelectorAll('.vsp-own')];
        own.forEach(box => {
            box.querySelectorAll('.vsp-chg').forEach(el => el.classList.remove('vsp-chg'));
            box.querySelectorAll('.vsp-haschg').forEach(el => el.classList.remove('vsp-haschg'));
            box.querySelectorAll('.vsp-gone').forEach(el => el.remove());
        });
        let clip = doc.clips[this.sel], base = clip && this.baseOf(clip.id);
        if (!base) {
            return;
        }
        let was = base.info.snap, now = this.snapOf(this.sel, doc), name = this.shortName(base.version);
        let same = (a, b) => this.printOf({ x: a }) == this.printOf({ x: b });
        let all = sel => own.flatMap(box => [...box.querySelectorAll(sel)]);
        let covered = new Set(), mark = el => el?.classList.add('vsp-chg');
        let gone = (before, text) => {
            if (before) {
                let line = document.createElement('div');
                line.className = 'vsp-gone';
                line.textContent = text;
                before.parentElement.insertBefore(line, before);
            }
        };
        let a = was.clip || {}, b = now.clip || {};
        // the clip's own settings
        for (let el of all('[data-clip-key]')) {
            let key = el.dataset.clipKey;
            covered.add(key);
            if (key in a || key in b) { // not: skip and the join, which belong to the project and are in no version
                same(a[key], b[key]) || mark(el);
            }
        }
        // stages: settings, LoRAs, keyframe strengths
        covered.add('stages').add('audioOnly');
        let sa = a.stages || [], sb = b.stages || [];
        for (let el of all('[data-stage][data-skey]')) {
            let si = parseInt(el.dataset.stage), key = el.dataset.skey;
            if (!same(sa[si]?.[key], sb[si]?.[key]) || (key == 'audioOnly' && !same(a.audioOnly, b.audioOnly))) {
                mark(el);
            }
        }
        for (let el of all('[data-lora]')) {
            let [si, li] = el.dataset.lora.split(':').map(n => parseInt(n)), lora = sb[si]?.loras?.[li];
            let old = (sa[si]?.loras || []).find(l => l.name == lora?.name);
            if (!old) {
                mark(el.closest('.vsp-lora')); // a LoRA the version did not have
            }
            else if (!same(old.weight, lora.weight)) {
                mark(el);
            }
        }
        for (let el of all('[data-kfs]')) {
            let [si, ki] = el.dataset.kfs.split(':').map(n => parseInt(n));
            same(sa[si]?.keyframeStrengths?.[ki] ?? 1, sb[si]?.keyframeStrengths?.[ki] ?? 1) || mark(el);
        }
        sb.forEach((stage, si) => {
            let names = (stage.loras || []).map(l => l.name), lost = (sa[si]?.loras || []).filter(l => !names.includes(l.name));
            if (lost.length) {
                gone(all(`[data-addlora="${si}"]`)[0], `${name} also had: ${lost.map(l => `${this.baseName(l.name)} (${l.weight})`).join(', ')}`);
            }
        });
        if (sa.length != sb.length) {
            gone(all('[data-fold="stages"] > .fb')[0]?.firstElementChild, `${name} had ${sa.length} stage${sa.length == 1 ? '' : 's'}`);
            sb.slice(sa.length).forEach((s, k) => mark(all('.vsp-stage')[sa.length + k]));
        }
        // keyframes
        covered.add('keyframes');
        let ka = a.keyframes || [], kb = b.keyframes || [];
        for (let el of all('[data-kf][data-kfkey]')) {
            let ki = parseInt(el.dataset.kf);
            same(ka[ki]?.[el.dataset.kfkey], kb[ki]?.[el.dataset.kfkey]) || mark(el);
        }
        kb.forEach((k, ki) => {
            let row = all(`[data-delkf="${ki}"]`)[0]?.closest('.vsp-ref');
            if (row && !same(ka[ki], k) && !row.querySelector('.vsp-chg')) {
                mark(row); // its picture
            }
        });
        if (ka.length > kb.length) {
            gone(all('[data-addkf]')[0], `${name} had ${ka.length} keyframe${ka.length == 1 ? '' : 's'}`);
        }
        // references
        covered.add('references');
        let ra = a.references || [], rb = b.references || [], file = r => r?.uploadedMedia?.fileName || r?.source || r?.kind || '?';
        rb.forEach((r, ri) => same(ra[ri], r) || mark(all(`[data-delref="${ri}"]`)[0]?.closest('.vsp-ref')));
        if (ra.some(r => !rb.some(x => same(x, r)))) {
            gone(all('[data-pickpic]')[0], `${name} had: ${ra.map(file).join(', ') || 'none'}`);
        }
        // the prompt
        let fa = was.fields || {}, fb = now.fields || {};
        for (let el of all('[data-val]')) {
            same(fa.values?.[el.dataset.val], fb.values?.[el.dataset.val]) || mark(el);
        }
        all('[data-tmpl]').forEach(el => same(fa.template, fb.template) || mark(el));
        all('[data-raw]').forEach(el => (was.fields && now.fields ? same(fa.raw, fb.raw) : same(was.text, now.text)) || mark(el));
        // the text for H3 follows the fields: marked only when the change is in the text itself
        let follows = all('[data-val].vsp-chg, [data-tmpl].vsp-chg').length > 0 && this.isOwnText(this.clipBody(this.sel) ?? '', this.proj.fields[clip.id], this.isContinued(this.sel, doc));
        all('[data-finaltext]').forEach(el => follows || same(`${was.text || ''}`.trim(), `${now.text || ''}`.trim()) || mark(el));
        // the start picture and its part
        all('[data-startpic]').forEach(el => same(was.start, now.start) || mark(el));
        all('.vsp-startpart').forEach(el => same(was.crop, now.crop) || mark(el));
        // sound and source video: their own field where it is a setting of the clip, and the section's name
        let rest = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => !covered.has(key) && !same(a[key], b[key]));
        for (let el of all('[data-au]')) {
            rest.includes(el.dataset.au) && mark(el);
        }
        let section = { audio: rest.filter(key => /audio/i.test(key)), src: rest.filter(key => key == 'initVideo') };
        for (let [fold, keys] of Object.entries(section)) {
            keys.length && all(`[data-fold="${fold}"]`)[0]?.classList.add('vsp-haschg');
        }
        // whatever has no field in the panel is at least named: nothing that differs stays unseen
        let other = rest.filter(key => !section.audio.includes(key) && !section.src.includes(key));
        if (other.length) {
            gone(own[own.length - 1]?.firstElementChild, `Also not as in ${name}: ${other.join(', ')}`);
        }
        own.forEach(box => box.querySelectorAll('.vsp-fold').forEach(fold => fold.querySelector('.vsp-chg, .vsp-gone') && fold.classList.add('vsp-haschg')));
    },

    // ---------- making ----------

    /** Clip i from a take, or what its fields show. Waits in line while another one is made. */
    async redo(i) {
        try {
            if (!await this.versionsReady()) {
                return;
            }
            let doc = this.readDoc(), clip = doc.clips[i];
            this.syncTakes(doc);
            if (clip.skipped) {
                this.fail(`MoviePanel: Clip ${i + 1} is skipped, it is not made.`);
                return;
            }
            if (this.isApproved(clip.id)) {
                this.fail(`MoviePanel: Clip ${i + 1} is approved, it is not made again. Click "Approved" to take the approval off first.`);
                return;
            }
            if (VSWorkflow.isVideo(clip)) { // nothing to make, so it does not wait and the panel stays open
                let v = await this.takeSource(i);
                this.render(true);
                if (v) {
                    this.playVersion(i, v);
                }
                return;
            }
            if (this.joinOf(i, doc).join == 'continue') {
                let before = doc.clips[i - 1];
                if (!this.picked(before.id) && !this.isRunning(before.id) && !this.isWaiting(before.id)) {
                    this.fail(`MoviePanel: Clip ${i + 1} continues Clip ${i}, and that has no finished version yet. Make Clip ${i} first, or press "Make missing clips".`);
                    return;
                }
            }
            this.queue([{ clip: clip.id, take: this.takesOf(clip.id).view }]);
        }
        catch (e) {
            this.fail(`MoviePanel: nothing started: ${e.message}`);
        }
    },

    /** ♪ on a version (owner 2026-12-25: "Build it"): the same picture, only the sound made again, from the fields as they are now. A new version. */
    async resound(name) {
        try {
            if (!await this.versionsReady()) {
                return;
            }
            let doc = this.readDoc(), i = this.sel, clip = doc.clips[i];
            this.syncTakes(doc);
            if (this.isApproved(clip.id)) {
                this.fail(`MoviePanel: Clip ${i + 1} is approved, nothing of it is made again. Click "Approved" to take the approval off first.`);
                return;
            }
            this.queue([{ clip: clip.id, take: this.takesOf(clip.id).view, sound: name }]);
        }
        catch (e) {
            this.fail(`MoviePanel: nothing started: ${e.message}`);
        }
    },

    // ---------- Approve, as in the Comfy timeline (owner 2026-12-24: "why is there no \"approved\""): the clip is done. No Make button touches it,
    // and its seed is locked to the approved version's. ----------

    /** The version a clip's approval is for, or null. A project saved before 2026-12-26 only says "approved": that was its ticked version. */
    approvedVersion(clipId) {
        let on = this.proj.approved, a = on?.[clipId];
        if (a === true) {
            let pick = this.takesOf(clipId).pick;
            a = this.isVersion(pick) ? on[clipId] = pick : null;
        }
        return a || null;
    },

    /** Approved: its approved version is there, has the tick, and is not outdated. An approval is off while its clip is outdated and comes back
     * when what made it outdated is put back (owner 2026-12-26, about "outdated" beside "Approved": "i think that they should lose their
     * approved status with being outdated", "i would expect it to REVERT to approve only if i revert the change that caused 'outdated'"). */
    isApproved(clipId, doc) {
        let a = this.approvedVersion(clipId);
        if (!a || !this.picked(clipId) || this.takesOf(clipId).pick != a) {
            return false;
        }
        doc ??= this.readDoc();
        let i = doc.clips.findIndex(c => c.id == clipId);
        return i >= 0 && !this.outdated(i, doc);
    },

    /** Was approved and is not now: why, for the card. Null when it is approved or never was. */
    approvalOff(clipId, doc) {
        let a = this.approvedVersion(clipId);
        if (!a || this.isApproved(clipId, doc)) {
            return null;
        }
        doc ??= this.readDoc();
        let i = doc.clips.findIndex(c => c.id == clipId), name = this.shortName(a), v = this.version(clipId, a);
        if (!v?.done) {
            return `${name} was approved and is gone`;
        }
        if (this.takesOf(clipId).pick != a) {
            return `${name} was approved and does not have the \u2713 now. Approved again when ${name} has the \u2713`;
        }
        return `${name} was approved and is outdated: it ${this.outdated(i, doc)}. Approved again when that is put back`;
    },

    toggleApproved(clipId) {
        let on = this.proj.approved ??= {}, doc = this.readDoc(), i = doc.clips.findIndex(c => c.id == clipId);
        if (this.approvedVersion(clipId)) {
            delete on[clipId]; // approved, or was approved: off for good
        }
        else {
            let v = this.picked(clipId), seed = v?.info?.made?.seed, why = v && this.outdated(i, doc);
            if (!v) {
                this.fail(`MoviePanel: Clip ${i + 1} has no finished version to approve.`);
                return;
            }
            if (why) {
                this.fail(`MoviePanel: Clip ${i + 1} is outdated (it ${why}) and cannot be approved as it is.`);
                return;
            }
            on[clipId] = v.version;
            if (seed >= 0) {
                (this.proj.seeds ??= {})[clipId] = { seed, lock: true };
            }
        }
        this.markDirty();
        this.render(true);
    },

    approveHtml(clip) {
        let on = this.isApproved(clip.id), v = this.picked(clip.id), off = this.approvalOff(clip.id);
        if (off) {
            return `<button class="vsp-btn wasapproved" data-approve="${clip.id}" title="${this.esc(off)}. Click to take the approval off for good">was approved</button>`;
        }
        return `<button class="vsp-btn${on ? ' approved' : ''}" data-approve="${clip.id}" title="${on ? 'Approved: no Make button makes this clip again. Click to take the approval off' : v ? `Approves ${this.shortName(v.version)} (the ticked version): no Make button makes this clip again, and its seed is locked` : 'Needs a finished version'}">${on ? 'Approved ✓' : 'Approve'}</button>`;
    },

    // ---------- Enabled / Disabled, as in the Comfy timeline (owner 2026-12-24: "you cut the enable,disable, why would you do that"; "TWO CLIPS /
    // esepically the CONTINUE ones i'm now doing") ----------

    toggleEnabled(clipId) {
        let on = this.proj.enabled ??= {};
        if (on[clipId]) {
            delete on[clipId];
        }
        else {
            on[clipId] = true;
        }
        this.markDirty();
        this.render(true);
    },

    enabledHtml(clip) {
        if (this.isApproved(clip.id)) {
            return `<span class="vsp-en approved" data-approve="${clip.id}" title="Approved: no Make button makes this clip again. Click to take the approval off">Approved</span>`;
        }
        let off = this.approvalOff(clip.id);
        if (off) {
            return `<span class="vsp-en wasapproved" data-approve="${clip.id}" title="${this.esc(off)}. Click to take the approval off for good">was approved</span>`;
        }
        let on = !!this.proj.enabled?.[clip.id];
        return `<span class="vsp-en${on ? ' on' : ''}" data-enclip="${clip.id}" title="${on ? 'Enabled: Make enabled clips makes a new version of this clip. Click to switch off' : 'Disabled: Make enabled clips leaves this clip alone. Click to switch on'}">${on ? 'Enabled' : 'Disabled'}</span>`;
    },

    /** One new version of every enabled clip, from what its fields show, in the film's order. A clip that continues goes on from the new version
     * of the clip before when that is enabled too (a finished version is ticked by itself), else from its ticked one. */
    async makeEnabled() {
        try {
            if (!await this.versionsReady()) {
                return;
            }
            let doc = this.readDoc(), clips = this.filmClips(doc), entries = [], wrong = [];
            this.syncTakes(doc);
            clips.forEach((clip, i) => {
                if (!this.proj.enabled?.[clip.id] || VSWorkflow.isVideo(clip) || this.isApproved(clip.id)) {
                    return;
                }
                let before = clips[i - 1];
                if (this.joinOf(i, doc).join == 'continue' && !entries.some(e => e.clip == before.id) && !this.picked(before.id) && !this.isRunning(before.id) && !this.isWaiting(before.id)) {
                    wrong.push(`Clip ${i + 1} continues Clip ${i}, and that is not enabled and has no finished version`);
                    return;
                }
                entries.push({ clip: clip.id, take: this.takesOf(clip.id).view });
            });
            if (wrong.length) {
                this.fail(`MoviePanel: nothing started:\n${wrong.join('\n')}`);
                return;
            }
            if (!entries.length) {
                this.fail('MoviePanel: no clip is enabled. Click "Disabled" on a clip in the list on the left to switch it on.');
                return;
            }
            this.queue(entries);
        }
        catch (e) {
            this.fail(`MoviePanel: nothing started: ${e.message}`);
        }
    },

    /** Everything that is missing or outdated, in the film's order; film = then the film from the picked versions. */
    async makeMissing(film) {
        try {
            if (!await this.versionsReady()) {
                return;
            }
            let doc = this.readDoc(), clips = this.filmClips(doc), anew = new Set(), entries = [], wrong = [];
            this.syncTakes(doc);
            clips.forEach((clip, i) => {
                if (this.isApproved(clip.id)) {
                    return;
                }
                let t = this.takesOf(clip.id), picked = this.picked(clip.id);
                if (this.isRunning(clip.id) || this.isWaiting(clip.id)) {
                    anew.add(i);
                    // it goes on from a clip that comes again after it: once more
                    if (!(this.joinOf(i, doc).join == 'continue' && entries.some(e => e.clip == clips[i - 1].id))) {
                        return;
                    }
                }
                else if (picked?.info.video && this.outdated(i, doc)) {
                    wrong.push(`Clip ${i + 1} ${this.outdated(i, doc)}`); // making something in its place would not be what was asked for
                    return;
                }
                else if (picked && !this.outdated(i, doc) && !(this.joinOf(i, doc).join == 'continue' && anew.has(i - 1))) {
                    return;
                }
                if (!picked && VSWorkflow.isVideo(clip) && this.joinOf(i, doc).join == 'continue') {
                    wrong.push(`Clip ${i + 1} has a source video, that cannot continue Clip ${i}: set the join to cut or crossfade`);
                    return;
                }
                anew.add(i);
                // a prepared [next] in the fields, else the picked version once more
                entries.push({ clip: clip.id, take: picked && this.isVersion(t.view) ? t.pick : t.view });
            });
            if (wrong.length) {
                this.fail(`MoviePanel: nothing started:\n${wrong.join('\n')}`);
                return;
            }
            if (film) {
                if (!clips.length) {
                    this.fail('MoviePanel: there is no clip to make a film from.');
                    return;
                }
                entries.push({ film: true });
            }
            if (!entries.length) {
                this.fail(anew.size ? 'MoviePanel: the missing clips are already being made.' : 'MoviePanel: no clip is missing or outdated.');
                return;
            }
            this.queue(entries);
        }
        catch (e) {
            this.fail(`MoviePanel: nothing started: ${e.message}`);
        }
    },

    async versionsReady() {
        if (!this.keepReady) {
            this.fail('MoviePanel: the page is still loading, try again in a moment.');
            return false;
        }
        await this.showing;
        await this.loadVersions();
        return true;
    },

    queue(entries) {
        this.keepState();
        if (!this.busyMaking() && entries[0]?.clip) {
            entries[0].direct = true; // starts at once, from the button
        }
        this.proj.line = [...(this.proj.line || []), ...entries];
        this.saveProj();
        this.render(true); // a film too: it is played here when it is finished (filmDone)
        this.startNext();
    },

    /** Starts what is first in line, when nothing is being made. */
    async startNext() {
        let proj = this.proj;
        if (this.starting || proj.run || !proj.line?.length) {
            return;
        }
        this.starting = true;
        try {
            let entry = proj.line[0];
            let started = entry.film ? await this.startFilm() : await this.startClip(entry);
            if (started) {
                proj.line.shift();
            }
            else {
                this.dropLine(proj);
            }
        }
        catch (e) {
            this.fail(`MoviePanel: nothing started: ${e.message}`);
            this.dropLine(proj);
        }
        finally {
            this.starting = false;
        }
        if (proj === this.proj) {
            this.saveProj();
            this.render();
            this.startNext(); // after a film the next one may go to Swarm at once
        }
    },

    /** Something went wrong: nothing after it starts, and that is said. */
    dropLine(proj, first = 1) {
        let left = (proj.line || []).slice(first), names = left.map(e => {
            let i = this.readDoc().clips.findIndex(c => c.id == e.clip);
            return e.film ? 'the film' : `Clip ${i + 1}`;
        });
        proj.line = [];
        if (left.length) {
            this.fail(`MoviePanel: not started either, because it was waiting: ${names.join(', ')}.`);
        }
    },

    /** The project gets its folder with the first version. */
    ownFolder() {
        if (!this.proj.film) {
            this.proj.film = this.newKey('f');
            this.versions = {};
            this.versionsFilm = this.proj.film;
        }
    },

    async startClip(entry) {
        let proj = this.proj, doc = this.readDoc(), i = doc.clips.findIndex(c => c.id == entry.clip);
        if (i < 0) {
            this.fail('MoviePanel: a clip that was waiting has been deleted.');
            return false;
        }
        this.syncTakes(doc);
        let t = this.takesOf(entry.clip);
        // a version that was typed over since: the fields are its [next] now, the version itself is still there
        let snap = this.snapOfTake(i, entry.take, doc);
        if (!snap) {
            this.fail(`MoviePanel: Clip ${i + 1}: what was waiting is no longer there.`);
            return false;
        }
        if (VSWorkflow.isVideo(snap.clip)) {
            return !!await this.takeSource(i, entry.take);
        }
        let { join, lock } = this.joinOf(i, doc), from = null, before = null;
        // "New sound only": the picture of that version stays, so its length, its size and what it took over stay too
        let source = entry.sound ? this.version(entry.clip, entry.sound) : null;
        if (entry.sound && !(source?.done && source.kept !== false && source.info && !source.info.video)) {
            this.fail(`MoviePanel: Clip ${i + 1}: ${this.shortName(entry.sound)} is no longer there, its sound cannot be made anew.`);
            return false;
        }
        if (source) {
            lock = source.info.made.lock || 0;
            from = source.info.from || null;
        }
        else if (join == 'continue') {
            before = this.picked(doc.clips[i - 1].id);
            if (!before) {
                this.fail(`MoviePanel: Clip ${i + 1} continues Clip ${i}, and that has no finished version.`);
                return false;
            }
            from = { key: this.takesOf(doc.clips[i - 1].id).key, version: before.version, lock };
        }
        let parts = await this.workflowParts(true, { index: i, snap });
        if (!parts) {
            return false;
        }
        let { clips: [c], files, negative, size, shift } = parts;
        c.lock = lock;
        c.length = VSWorkflow.newFrames(c.seconds, !lock) + lock;
        if (source) {
            if (source.info.width != size.width || source.info.height != size.height) {
                this.fail(`MoviePanel: ${this.shortName(entry.sound)} of Clip ${i + 1} was made in ${source.info.width} × ${source.info.height}, the project is ${size.width} × ${size.height} now. Its sound cannot be made anew in another size.`);
                return false;
            }
            Object.assign(c, { length: source.info.made.length, join: source.info.made.join, seconds: source.info.made.seconds });
        }
        this.setStart(c, snap.start && !lock, snap.crop);
        if (before) {
            let b = before.info;
            if (b.width != size.width || b.height != size.height) {
                this.fail(`MoviePanel: Clip ${i} was made in ${b.width} × ${b.height}, the project is ${size.width} × ${size.height} now. Clip ${i + 1} cannot continue it: redo Clip ${i} first.`);
                return false;
            }
            if (b.made.length < lock) {
                this.fail(`MoviePanel: Clip ${i} is shorter than the ${lock} frames that Clip ${i + 1} takes over.`);
                return false;
            }
        }
        let pictures = await this.picturesToComfy([c]);
        this.ownFolder();
        let info = { snap, made: c, width: size.width, height: size.height, shift, negative, files, from, ...(source ? { sound_of: entry.sound } : {}) };
        let d = await this.request('VSPanelClipNew', { film: proj.film, clip: t.key, data: JSON.stringify(info) });
        if (proj !== this.proj) {
            this.fail(`MoviePanel: Clip ${i + 1} was not started, another project was opened.`);
            return false;
        }
        (this.versions[t.key] = this.versions[t.key] || []).push({ version: d.version, folder: d.folder, started: false, done: false, info });
        // The selection goes along to the new version when it was the [next] that is made now, or when the button was pressed with
        // nothing running. A finished version that is selected stays selected when a waiting one starts by itself: its clip is in the
        // window (owner 2026-12-26: "the window in which i just wanted to watch the done film disappeared, because it switches to the next gen").
        if (t.view == entry.take && (entry.direct || !this.isVersion(entry.take))) {
            t.view = d.version; // typed over since the button: syncTakes makes that a [next]
        }
        t.drafts = t.drafts.filter(x => x.id != entry.take);
        proj.line.forEach(e => e.take == entry.take && (e.take = d.version)); // the same one asked for twice: once more
        this.seedUsed(entry.clip, c.seed);
        proj.run = { clip: entry.clip, key: t.key, version: d.version, folder: d.folder };
        this.quiet = 0;
        this.runChanged(proj.dirty, false);
        let workflow = VSWorkflow.film({ clips: [c], files, pictures, width: size.width, height: size.height, shift, negative, folder: d.folder, from: before?.folder, fromVideo: before?.info.video ? before.info.made : null, soundOf: source?.folder });
        this.toSwarm(workflow, [c], { width: size.width, height: size.height, shift, files, keep: false, kept: `${proj.film}/${t.key}/${d.version}` });
        return true;
    },

    /** The film from the picked versions. */
    async startFilm() {
        let doc = this.readDoc(), list = this.filmClips(doc), problems = [];
        let kept = list.map((clip, i) => {
            let v = this.picked(clip.id), why = this.outdated(i, doc);
            if (!v || why) {
                problems.push(`Clip ${i + 1}: ${v ? why : 'no finished version'}`);
            }
            return v;
        });
        let sizes = new Set(kept.filter(v => v).map(v => `${v.info.width} × ${v.info.height}`));
        if (sizes.size > 1) {
            problems.push(`The clips have different sizes: ${kept.map((v, i) => v && `Clip ${i + 1} ${v.info.width} × ${v.info.height}`).filter(x => x).join(', ')}`);
        }
        let clips = problems.length ? [] : kept.map((v, i) => Object.assign({}, v.info.made, { index: i }, this.joinOf(i, doc)));
        problems.push(...VSWorkflow.joinProblems(clips));
        let files = null;
        if (!problems.length) {
            let resolved = VSWorkflow.resolve([], await this.comfyLists(true), true);
            files = resolved.files;
            problems.push(...resolved.problems);
        }
        if (problems.length) {
            this.fail('MoviePanel: no film:\n' + problems.join('\n'));
            return false;
        }
        let { width, height } = kept[0].info, shift = kept.find(v => !v.info.video)?.info.shift;
        this.toSwarm(VSWorkflow.keptFilm({ clips, folders: kept.map(v => v.folder), files, sound: !this.proj.noSound }), clips, { width, height, shift, files, keep: true });
        this.filmStarted();
        // what this film is made from, for its card in the list of films
        this.filmRun.record = { clips: list.map((clip, i) => ({ key: this.takesOf(clip.id).key, version: kept[i].version })), length: this.outputSeconds(doc).replace(' output', '') };
        return true;
    },

    /** Through Swarm's own Generate, only with the finished workflow in place of the page's settings. keep = Swarm saves the video (the film does,
     * a single clip is only shown: it is kept in its folder). kept = 'film/clip/version' of a single clip, for the moving preview in the panel. */
    toSwarm(workflow, clips, { width, height, shift, files, keep, kept }) {
        // null = left out: while VideoStages is still installed, it checks its own data at every start and can stop it
        mainGenHandler.doGenerate({ videostages: null }, {}, input => {
            for (let key of Object.keys(input)) {
                delete input[key];
            }
            let shown = clips.find(c => !c.video) || clips[0]; // a finished video may not say what it was made with
            // model, seed, size and text are only for Swarm's display, the file's name and its info; ComfyUI gets everything from the workflow.
            // The model is the first clip's: the page's own Model field showed one that was not in the film at all (owner 2026-12-24).
            Object.assign(input, {
                images: 1, comfyworkflowraw: JSON.stringify(workflow), noloadmodels: true, seed: shown.seed, width, height,
                prompt: clips.map(c => c.text).filter(x => x).join('\n\n'), ...(shown.model ? { model: shown.model.replace(/\\/g, '/').replace(/\.safetensors$/i, '') } : {}),
                extra_metadata: { film_clips: VSWorkflow.filmInfo(clips, shift, files), ...(kept ? { movie_clip: kept } : {}), ...(keep && !kept ? { movie_film: '1' } : {}) }, ...(keep ? {} : { donotsave: true })
            });
        });
    },

    // ---------- a finished video as a clip (owner 2026-12-24: "also i could use the already done ones as clip0 / the FINISHED ones") ----------

    /** Our own nodes read the file; no run is needed, so it also works while something is being made. */
    async comfyVideo(call, data) {
        let answer = await fetch(`/ComfyBackendDirect/api/toolbox_h3/${call}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
        if (answer.status == 404 || answer.status == 405) {
            throw new Error('ComfyUI does not have the Toolbox\'s new nodes yet: restart Swarm.');
        }
        let d = answer.ok ? await answer.json() : { error: `ComfyUI did not answer (${answer.status})` };
        if (d.error) {
            throw new Error(d.error);
        }
        return d;
    },

    /** Clip i's Source video, copied into a new version of the clip and ticked; the version, or null (and said why). The same video and part again
     * is only ticked. take = as for redo, else what the fields show. */
    async takeSource(i, take = null) {
        let proj = this.proj, doc = this.readDoc(), clipId = doc.clips[i].id, t = this.takesOf(clipId);
        try {
            this.syncTakes(doc);
            take ??= t.view;
            let snap = this.snapOfTake(i, take, doc), src = snap.clip.initVideo, name = src.fileName;
            let same = (this.versionsOf(clipId) || []).find(v => v.done && v.info?.video && this.printOf(v.info.snap.clip.initVideo) == this.printOf(src));
            if (same) {
                t.pick = same.version;
                this.runChanged(proj.dirty);
                return same;
            }
            if (!src.vspPath) {
                throw new Error(`the path of ${name} is not known, type it into Source video again`);
            }
            let path = this.localPath(src.vspPath), look = await this.comfyVideo('look', { path });
            let first = Math.round(src.startSeconds * VSWorkflow.FPS), left = look.frames - first;
            // Out is in tenths of a second: the last one means the video's end
            let length = src.startSeconds + src.lengthSeconds > look.frames / VSWorkflow.FPS - 0.11 ? left : Math.min(left, Math.round(src.lengthSeconds * VSWorkflow.FPS));
            if (length < 1) {
                throw new Error(`${name} has only ${look.frames} frames, In is after its end`);
            }
            let swarm = {};
            if (look.comment.startsWith('{')) { // what Swarm noted in it; other programs write what they like there
                try {
                    swarm = JSON.parse(look.comment);
                }
                catch (e) {
                    this.fail(`MoviePanel: ${name} is taken, but what it was made with could not be read from it: ${e.message}`);
                }
            }
            let was = swarm.sui_image_params || {}, info = {
                snap, video: path, width: look.width, height: look.height, fps: look.fps, frames: look.frames, from: null,
                made: { index: i, video: name, first, length, text: was.prompt || '', model: was.model || '', seed: was.seed ?? -1, of: swarm.sui_extra_data?.film_clips || [], loras: [], pictures: [] }
            };
            if (proj !== this.proj) {
                throw new Error('another project was opened');
            }
            this.ownFolder();
            let made = await this.request('VSPanelClipNew', { film: proj.film, clip: t.key, data: JSON.stringify(info) });
            try {
                await this.comfyVideo('take', { path, folder: made.folder });
            }
            catch (e) {
                await this.request('VSPanelClipDelete', { film: proj.film, clip: t.key, version: made.version });
                throw e;
            }
            t.pick = made.version;
            if (t.view == take) {
                t.view = made.version; // changed meanwhile: syncTakes makes that a [next]
            }
            t.drafts = t.drafts.filter(d => d.id != take);
            this.runChanged(proj.dirty);
            await this.loadVersions();
            return proj === this.proj ? this.version(clipId, made.version) : null;
        }
        catch (e) {
            this.fail(`MoviePanel: Clip ${i + 1}: the video was not taken: ${e.message}`);
            return null;
        }
    },

    // ---------- the running clip ----------

    /** Is the run still somewhere: in ComfyUI's queue (its folder is in the workflow) or in Swarm on its way there? */
    async runAlive(run) {
        let answer = await fetch('/ComfyBackendDirect/api/queue', { cache: 'no-store' });
        if (!answer.ok) {
            throw new Error(`ComfyUI's queue did not answer (${answer.status})`);
        }
        if ((await answer.text()).includes(JSON.stringify(run.folder).slice(1, -1))) {
            run.seen = true;
            return true;
        }
        if (run.seen) {
            return false; // it was in ComfyUI and is gone; what else Swarm is doing does not matter
        }
        let { status } = await this.request('GetCurrentStatus', {});
        return ['waiting_gens', 'loading_models', 'waiting_backends', 'live_gens'].some(k => status[k] > 0);
    },

    /** Every few seconds while a clip is being made; also after a page reload, or when its project is opened again. */
    async watchRun() {
        let proj = this.proj, run = proj.run;
        if (!run || this.watching || this.starting) {
            return;
        }
        this.watching = true;
        try {
            let news = await this.loadVersions();
            if (proj !== this.proj || run !== proj.run) {
                return;
            }
            let v = this.version(run.clip, run.version);
            if (v?.done) {
                await this.runEnded(run, v);
            }
            else if (await this.runAlive(run)) {
                this.quiet = 0;
                if (news) {
                    this.render();
                }
            }
            else if (++this.quiet >= 3) { // between Swarm and ComfyUI it can be in neither for a moment
                await this.runEnded(run, null);
            }
            this.watchFailed = null;
        }
        catch (e) {
            if (this.watchFailed != e.message) {
                this.watchFailed = e.message;
                this.fail(`MoviePanel: cannot see how the running clip is doing: ${e.message}`);
            }
        }
        finally {
            this.watching = false;
        }
    },

    /** The run is over, v = its finished version or null when it was stopped or failed. A [next] written meanwhile moves into the fields. */
    async runEnded(run, v) {
        let proj = this.proj, t = proj.takes?.[run.clip], wasDirty = proj.dirty;
        this.finishLive(run, v);
        proj.run = null;
        if (t) {
            if (v) {
                t.pick = v.version;
                // made again while its approval was off: the new version is one that was never approved
                if (proj.approved?.[run.clip]) {
                    delete proj.approved[run.clip];
                }
            }
            let next = t.drafts.find(d => d.pencil == run.version);
            if (next) {
                delete next.pencil;
                if (t.view == run.version) {
                    await this.showTake(run.clip, next.id);
                }
            }
        }
        // a run that failed drops what waits behind it; one the owner stopped does not: the next in line starts
        if (!v && proj.line?.length && !run.stopped) {
            this.dropLine(proj, 0);
        }
        this.runChanged(wasDirty);
        this.render();
        this.startNext();
    },

    /** ✎ beside the running version: the next prompt, starting from this one or going on with the one already begun. */
    async pencil() {
        let doc = this.readDoc(), clip = doc.clips[this.sel], t = this.takesOf(clip.id), run = this.proj.run;
        let next = t.drafts[t.drafts.length - 1];
        if (!next) {
            next = { id: this.newKey('n'), snap: this.snapOf(this.sel, doc) };
            t.drafts.push(next);
        }
        next.pencil = run?.version;
        await this.showTake(clip.id, next.id);
        this.render(true);
    },

    // ---------- the row ----------

    /** Shows a version's prompt and settings. It is not played: the player covers the settings (owner 2026-12-24: "don't autoreplace the whole
     * important part with a preview that noone asked for, when changing clips"), ▶ on the version does that. */
    async clickTake(take) {
        let clip = this.readDoc().clips[this.sel];
        await this.showTake(clip.id, take);
        // Owner 2026-12-25: "Choosing moves the ✓". Choosing a finished version also makes it the one that goes into the film: the ✓ could only
        // be moved with "Use" in the player, so Make film made the same film again whatever was chosen ("it does the first one over and over").
        // An approved clip keeps its ✓: the approval is for that version.
        let v = this.version(clip.id, take), t = this.takesOf(clip.id);
        if (v?.done && v.info && t.pick != take && !this.isApproved(clip.id)) {
            t.pick = take;
            this.markDirty();
        }
        if (this.big?.clip) {
            this.closeBig();
        }
        this.render(true);
    },

    /** ▶ on a version: only plays it, the fields stay as they are. */
    playChip(name) {
        this.playVersion(this.sel, this.version(this.readDoc().clips[this.sel].id, name));
    },

    /** The prompt fields of another clip into the selected one, as a new [next] (owner 2026-12-24: "just the pmpt filds"). The clip keeps its
     * template; pictures, LoRAs, length and stages stay. A clip without fields gives its text. */
    copyPrompt(from) {
        let doc = this.readDoc(), i = this.sel, clip = doc.clips[i], source = this.proj.fields[doc.clips[from].id], f = this.proj.fields[clip.id];
        let body = this.clipBody(from) ?? '', made;
        if (!source || source.template == this.RAW) {
            made = { template: this.RAW, values: { ...(f?.values || {}) }, raw: source ? source.raw || '' : body };
        }
        else {
            // a clip that is only text has no template to keep: the one for its place
            let template = f && f.template != this.RAW ? f.template : source.template == 'first_clip' && i > 0 ? 'next_clip' : source.template == 'next_clip' && i == 0 ? 'first_clip' : source.template;
            made = this.newFields(template, null);
            Object.assign(made.values, f?.values || {});
            let names = t => this.fieldsOf(this.templates[t] || '').filter(x => !x.project).flatMap(x => x.kind == 'camera' ? ['camera', 'camera_of', 'amplitude', 'speed'] : [x.name]);
            let has = new Set(names(template));
            for (let name of names(source.template)) {
                if (has.has(name)) {
                    made.values[name] = source.values?.[name] ?? '';
                }
            }
            if (body && !this.isOwnText(body, source, this.isContinued(from, doc))) {
                this.fail(`MoviePanel: Clip ${from + 1}'s prompt was changed outside the panel. Its fields were copied, not that text.`);
            }
        }
        let t = this.takesOf(clip.id), old = t.drafts.find(d => d.id == t.view);
        if (old && this.promptTouched(i, f)) { // a version in the fields stays by itself
            old.snap = this.snapOf(i, doc);
            let id = this.newKey('n');
            t.drafts.push({ id, snap: null, from: old.from });
            t.view = id;
        }
        if (source?.speakers) {
            made.speakers = JSON.parse(JSON.stringify(source.speakers)); // its earlier-form lines are written as in the clip they come from
        }
        this.keepSpeakers(made);
        this.proj.fields[clip.id] = made;
        this.writeClip(i);
        this.render(true);
    },

    /** Has anything been written into this clip's prompt, or is it as "+ Add clip" made it? */
    promptTouched(i, f) {
        if (!f || f.template == this.RAW) {
            return !!(f ? f.raw : this.clipBody(i))?.trim();
        }
        let fresh = this.newFields(f.template, null).values;
        return Object.keys(f.values || {}).some(k => !this.CARRIED.includes(k) && (f.values[k] || '') != (fresh[k] || ''));
    },

    async deleteDraft(id) {
        let clip = this.readDoc().clips[this.sel], t = this.takesOf(clip.id);
        if (!confirm(`Throw away this prepared prompt of Clip ${this.sel + 1}?`)) {
            return;
        }
        if (t.view == id) {
            let versions = this.versionsOf(clip.id) || [];
            let other = (this.version(clip.id, t.pick) || versions[versions.length - 1])?.version || t.drafts.find(d => d.id != id)?.id;
            if (!other) {
                return;
            }
            await this.showTake(clip.id, other);
            if (t.view == id) {
                return; // the other one could not be shown, and that was said
            }
        }
        t.drafts = t.drafts.filter(d => d.id != id);
        this.markDirty();
        this.render(true);
    },

    /** ✕ on a version in the row: the only delete (owner 2026-12-24 about the one that was in the player: "at best, thoughtlessly placed", "obsoleted by the X in the clips"). */
    async deleteChip(name) {
        let id = this.readDoc().clips[this.sel].id, v = this.version(id, name);
        if (v) {
            await this.deleteVersion(id, v);
        }
    },

    async deleteVersion(clipId, v) {
        let i = this.readDoc().clips.findIndex(c => c.id == clipId), t = this.takesOf(clipId);
        // owner 2026-12-24: the prompt in the fields must not go with a stopped run that is deleted
        let what = t.view == v.version ? 'Its prompt and settings stay in the fields as a [next].' : 'Its video, prompt and settings are gone then.';
        if (!confirm(`Delete ${this.shortName(v.version)} of Clip ${i + 1} for good? ${what}`)) {
            return;
        }
        try {
            await this.request('VSPanelClipDelete', { film: this.proj.film, clip: t.key, version: v.version });
            this.closeBig();
            await this.loadVersions();
            if (t.pick == v.version) {
                t.pick = (this.versionsOf(clipId) || []).filter(x => x.done).pop()?.version || null;
            }
            if (t.view == v.version) {
                this.seedStays(clipId, v);
                let id = this.newKey('n');
                t.drafts.push({ id, snap: null });
                t.view = id;
            }
            this.markDirty();
            this.dropPreviews(`${this.proj.film}/${t.key}/${v.version}`);
        }
        catch (e) {
            this.fail(e.message);
        }
        this.render(true);
    },

    /** Takes a deleted version out of Swarm's previews too (owner 2026-12-24: "you don't remove what gets deleted in the panel ... those stays in
     * swarm's previews"). If it is the one in the centre, the next one is shown as after Swarm's own Delete (User Settings: Delete Image Behavior). */
    dropPreviews(kept) {
        let blocks = [...document.getElementById('current_image_batch').querySelectorAll('.image-block')].filter(b => this.keptOf(b.dataset.metadata)?.join('/') == kept);
        let shown = () => currentImgSrc && this.keptOf(currentMetadataVal)?.join('/') == kept;
        if (shown()) {
            let behavior = getUserSetting('ui.deleteimagebehavior', 'next'), next = behavior == 'next', open = imageFullView.isOpen();
            if (behavior == 'nothing' || !(shiftToNextImagePreview(next, open) || shiftToNextImagePreview(!next, open))) {
                imageFullView.close();
            }
        }
        blocks.forEach(b => removeImageBlockFromBatch(b));
        if (shown()) {
            setCurrentImage(null);
        }
    },

    /** Which kept clip a video in Swarm's preview is: [film, clip, version], or null. */
    keptOf(metadata) {
        if (!`${metadata || ''}`.includes('"movie_clip"')) {
            return null;
        }
        let kept = JSON.parse(metadata).sui_extra_data?.movie_clip?.split('/');
        return kept?.length == 3 ? kept : null;
    },

    // ---------- looking at a version ----------

    async blobUrl(path) {
        return URL.createObjectURL(await (await fetch(await this.request('VSPanelMedia', { path }).then(d => d.data))).blob());
    },

    /** The last frame of a finished version, as a PNG data URL: read out of its clip.mp4 in the page. */
    async lastFrame(v) {
        let url = await this.blobUrl(`${v.folder}\\clip.mp4`);
        try {
            let video = document.createElement('video');
            let wait = name => new Promise((ok, no) => {
                video.addEventListener(name, ok, { once: true });
                video.addEventListener('error', () => no(new Error('the browser could not read its video')), { once: true });
            });
            video.muted = true;
            video.preload = 'auto';
            let loaded = wait('loadeddata');
            video.src = url;
            await loaded;
            // a source video of which only a part is the clip ends where that part ends (as playVersion stops there)
            let part = v.info.video && v.info.made.length < v.info.frames;
            let end = part ? (v.info.made.first + v.info.made.length) / VSWorkflow.FPS : video.duration;
            let seeked = wait('seeked');
            video.currentTime = Math.max(0, end - 0.5 / VSWorkflow.FPS); // the middle of the last frame
            await seeked;
            if (!video.videoWidth) {
                throw new Error('its video has no picture');
            }
            let canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            canvas.getContext('2d').drawImage(video, 0, 0);
            return canvas.toDataURL('image/png');
        }
        finally {
            URL.revokeObjectURL(url);
        }
    },

    /** The end picture of a finished version for its clip's card, small. Read out of clip.mp4 once (the whole clip has to come over for that),
     * then kept as end.jpg beside the clip, so that every later look reads only that file. One at a time: seven clips at once would be seven
     * whole films in the page. */
    endPicture(clipId, v, key = null) {
        this.ends = this.ends || {};
        if (!this.ends[v.folder]) {
            if (v.end) {
                this.ends[v.folder] = this.image(`${v.folder}\\end.jpg`);
            }
            else {
                let film = this.proj.film;
                key ??= this.takesOf(clipId).key;
                let read = async () => {
                    let img = new Image(), full = await this.lastFrame(v);
                    await new Promise((ok, no) => {
                        img.onload = ok;
                        img.onerror = () => no(new Error('the end picture could not be read'));
                        img.src = full;
                    });
                    let canvas = document.createElement('canvas'), scale = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
                    canvas.width = Math.round(img.naturalWidth * scale);
                    canvas.height = Math.round(img.naturalHeight * scale);
                    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                    let data = canvas.toDataURL('image/jpeg', 0.88);
                    // not kept = read again at the next start of the panel; the card has its picture all the same
                    this.request('VSPanelClipEnd', { film, clip: key, version: v.version, data }).catch(e => this.fail(`MoviePanel: the end picture of ${this.shortName(v.version)} could not be kept: ${e.message}`));
                    return data;
                };
                this.endLine = this.ends[v.folder] = (this.endLine || Promise.resolve()).catch(() => {}).then(read);
            }
            this.ends[v.folder].catch(() => delete this.ends[v.folder]);
        }
        return this.ends[v.folder];
    },

    /** "Last frame of Clip N" in References (owner 2026-12-25: after a cut "her hand goes back to the start pic position, i can't get it to
     * carry on in the posiition accomplished in the frist 4 clips" - the start picture was the only picture the clip had). The last frame of
     * the ✓ version of the clip before is kept as a file beside that version, joins the project pictures and is ADDED to this clip's
     * references; the pictures the clip has stay. */
    async lastFrameReference() {
        let proj = this.proj, doc = this.readDoc(), i = this.sel, clipId = doc.clips[i]?.id, before = doc.clips[i - 1];
        let v = before && this.picked(before.id);
        if (!v) {
            this.fail(`MoviePanel: Clip ${i} has no finished version with the ✓.`);
            return;
        }
        try {
            let data = await this.lastFrame(v);
            let { path } = await this.request('VSPanelClipFrame', { film: proj.film, clip: this.takesOf(before.id).key, version: v.version, data });
            if (proj !== this.proj) {
                return;
            }
            delete this.images[path]; // written again: not the copy read earlier
            let ref = await this.referenceFor(path);
            if (proj !== this.proj) {
                return;
            }
            if (!this.proj.pictures.includes(path)) {
                this.proj.pictures.push(path);
                this.markDirty();
            }
            this.editDoc(d => {
                let clip = d.clips.find(c => c.id == clipId);
                if (clip && !(clip.references || []).some(r => r.kind == 'image' && r.uploadedMedia?.fileName == ref.uploadedMedia.fileName)) {
                    clip.references = (clip.references || []).concat([ref]);
                }
            });
            this.render(true);
        }
        catch (e) {
            this.fail(`MoviePanel: the last frame of Clip ${i}'s ${this.shortName(v.version)} was not added: ${e.message}`);
        }
    },

    /** Plays a version large over the right column: its own file, nothing else (owner 2026-12-25 about the join that was played from two videos:
     * "the whole preview is worthless if it distorts things"). A join is only to be judged in the film: Play film. */
    async playVersion(i, v) {
        this.closeBig();
        let clipId = this.readDoc().clips[i].id, from = v.info?.from;
        let el = document.createElement('div');
        el.className = 'vsp-big';
        el.innerHTML = `<div class="bh"><span>Clip ${i + 1} · ${this.shortName(v.version)}${v.info?.video ? ` · ${this.esc(v.info.made.video)}` : ''}${from ? ` · begins with the ${from.lock} frames it took over; the join itself is in Play film` : ''}</span><button class="vsp-btn small em" data-use="1">Use</button>`
            + `</div><div class="bm"><video controls></video></div>`;
        let big = this.big = { el, proj: this.proj, clip: clipId, version: v.version, urls: [] };
        let video = el.querySelector('video'), use = el.querySelector('[data-use]');
        big.mark = () => {
            let on = this.takesOf(clipId).pick == v.version;
            use.disabled = on;
            use.textContent = on ? 'Used ✓' : 'Use';
        };
        big.mark();
        el.addEventListener('mousedown', e => e.target.tagName != 'VIDEO' && e.preventDefault());
        use.addEventListener('click', () => {
            this.takesOf(clipId).pick = v.version;
            big.mark();
            this.markDirty();
            this.render(true);
        });
        this.lightbox(el);
        try {
            let url = await this.blobUrl(`${v.folder}\\clip.mp4`);
            if (this.big !== big) {
                URL.revokeObjectURL(url);
                return;
            }
            big.urls = [url];
            video.muted = !!this.proj.noSound;
            video.src = url;
            if (v.info.video && v.info.made.length < v.info.frames) { // only the part that is used, once
                let stop = (v.info.made.first + v.info.made.length) / VSWorkflow.FPS;
                video.currentTime = v.info.made.first / VSWorkflow.FPS;
                let look = () => {
                    if (video.currentTime >= stop) {
                        video.pause();
                        video.removeEventListener('timeupdate', look);
                    }
                };
                video.addEventListener('timeupdate', look);
            }
            video.play().catch(() => {}); // the browser wants a click first: the controls are there
        }
        catch (e) {
            this.fail(`MoviePanel: ${this.shortName(v.version)} of Clip ${i + 1} could not be played: ${e.message}`);
        }
    },

    /** The whole film before it is saved (owner 2026-12-24: "what is STILL missing is the preview of the whole movie"). It IS the film: the film
     * node joins the ticked versions exactly as Make film does and keeps the file beside the first clip instead of handing it to Swarm's output;
     * one file is played (owner 2026-12-25, about a preview that changed between the clips' own videos: "how the fuck do i gain anything by trying
     * to judge a defective version"). No clip is made. The same ticks and joins again play the file that is there. */
    async playFilm() {
        this.closeBig();
        let doc = this.readDoc(), list = this.filmClips(doc), notes = [], parts = [];
        list.forEach((clip, i) => {
            let v = this.picked(clip.id);
            if (!v) {
                notes.push(`Clip ${i + 1} has no finished version: left out`);
                return;
            }
            if (this.outdated(i, doc)) {
                notes.push(`Clip ${i + 1} is outdated`);
            }
            parts.push({ i, v });
        });
        if (!parts.length) {
            this.fail('MoviePanel: no clip of this film has a finished version yet, there is nothing to play.');
            return;
        }
        // a clip follows as its join says; after a clip that was left out it can only be cut in
        let clips = parts.map((p, k) => Object.assign({}, p.v.info.made, { index: p.i }, k && parts[k - 1].i == p.i - 1 ? this.joinOf(p.i, doc) : { join: 'cut', lock: 0, fade: 0 }));
        let problems = VSWorkflow.joinProblems(clips), files = null;
        if (!problems.length) {
            let resolved = VSWorkflow.resolve([], await this.comfyLists(true), true);
            files = resolved.files;
            problems.push(...resolved.problems);
        }
        if (problems.length) {
            this.fail('MoviePanel: the film cannot be played:\n' + problems.join('\n'));
            return;
        }
        let folders = parts.map(p => p.v.folder), sound = !this.proj.noSound, hash = 2166136261;
        for (let ch of JSON.stringify([folders, clips.map(c => [c.join, c.lock, c.fade, c.first, c.length]), sound])) {
            hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
        }
        let name = `film_${hash.toString(36)}.mp4`, path = `${folders[0]}\\${name}`, fps = VSWorkflow.FPS, at = 0, end = 0;
        // where each clip comes in, in the film's seconds: as the film node places them
        clips.forEach((c, k) => {
            let over = k ? c.lock || c.fade || 0 : 0;
            at = end - over;
            parts[k].at = (at + (c.join == 'continue' ? Math.floor(over / 2) : 0)) / fps;
            end = at + c.length;
        });
        let el = document.createElement('div');
        el.className = 'vsp-big';
        el.innerHTML = `<div class="bh"><span>The film from the ticked versions, joined as Make film joins it${sound ? '' : ' · no sound'}${notes.length ? ` · ⚠ ${this.esc(notes.join(' · '))}` : ''}</span></div>`
            + `<div class="bm"><video controls></video><div class="vsp-wait">looking for the film…</div></div>`
            + `<div class="vsp-film"><span>Go to</span>${parts.map((p, k) => `<button class="vsp-btn small" data-at="${Math.max(0, p.at - (k ? 2 : 0))}" title="${k ? `2 s before Clip ${p.i + 1} comes in` : 'The beginning'}">${k ? '→ ' : ''}Clip ${p.i + 1}</button>`).join('')}</div>`;
        let big = this.big = { el, proj: this.proj, urls: [] };
        let video = el.querySelector('video'), wait = el.querySelector('.vsp-wait');
        el.addEventListener('mousedown', e => e.target.tagName != 'VIDEO' && e.preventDefault());
        el.querySelectorAll('[data-at]').forEach(b => b.addEventListener('click', () => {
            video.currentTime = Number(b.dataset.at);
            video.play().catch(() => {});
        }));
        this.lightbox(el);
        let get = async () => {
            try {
                return await this.blobUrl(path);
            }
            catch (e) {
                if (!`${e.message}`.includes('file not found')) {
                    throw e;
                }
                return null;
            }
        };
        try {
            let url = await get();
            if (!url && this.big === big) {
                let { width, height } = parts[0].v.info, shift = parts.find(p => !p.v.info.video)?.v.info.shift;
                this.toSwarm(VSWorkflow.keptFilm({ clips, folders, files, sound, preview: { folder: folders[0], name } }), clips, { width, height, shift, files, keep: false });
                wait.textContent = 'Joining the ticked versions to the film… No clip is made; it waits behind whatever Swarm is making now.';
                let idle = 0;
                while (!url && this.big === big) {
                    await new Promise(r => setTimeout(r, 2000));
                    // the file is only asked for once Swarm has nothing running: every miss is an error line in Swarm's log
                    let s = (await this.request('GetCurrentStatus', {})).status;
                    idle = s.waiting_gens + s.loading_models + s.waiting_backends + s.live_gens > 0 ? 0 : idle + 1;
                    if (idle >= 2) {
                        url = await get();
                        if (!url && idle >= 4) {
                            throw new Error('Swarm has finished and the film is not there. Swarm\'s own message says why; if there was none, ComfyUI does not have this Toolbox version\'s nodes yet (restart Swarm).');
                        }
                    }
                }
            }
            if (this.big !== big) {
                url && URL.revokeObjectURL(url);
                return;
            }
            big.urls = [url];
            wait.remove();
            video.muted = !sound;
            video.src = url;
            video.play().catch(() => {});
        }
        catch (e) {
            if (this.big === big) {
                this.closeBig();
            }
            this.fail(`MoviePanel: the film could not be played: ${e.message}`);
        }
    }
});

sessionReadyCallbacks.push(() => {
    vsPanel.hookLive();
});
