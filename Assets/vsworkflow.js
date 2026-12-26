/** MoviePanel: "Save as Comfy workflow" (owner 2026-12-23: going from the panel to the ComfyUI workflow by hand "is horrible").
 * Turns the open project into a ComfyUI workflow for the node pack ComfyUI-H3-TimelineLongVideos (locked joins: the end of a clip is
 * the fixed start of the next one). Only the pack's node names and fields are used here, none of its code.
 * What the workflow cannot do is never left out silently: collect() lists it and nothing is written. */
class VSWorkflow {
    static get FPS() { return 24; }

    /** The pack locks 39 + 51 x n frames. The panel's overlap goes to the nearest of these (owner: "sounds good"). */
    static lockFrames(overlap) {
        return [39, 90, 141].reduce((best, n) => Math.abs(n - overlap) < Math.abs(best - overlap) ? n : best);
    }

    /** Frames of new picture a clip gets: the first clip and one after a cut on H3's 17n+5 grid, the others in steps of 51 (both rounded up by the pack). */
    static newFrames(seconds, first) {
        let frames = Math.max(first ? 5 : 17, Math.ceil(seconds * VSWorkflow.FPS - 1e-6));
        return first ? 5 + Math.ceil((frames - 5) / 17) * 17 : Math.ceil(frames / 51) * 51;
    }

    /** Swarm writes MiniMax/name, ComfyUI lists MiniMax\name.safetensors. Returns ComfyUI's spelling, or null when it is not in the list. */
    static match(list, name) {
        let norm = n => `${n}`.replace(/\\/g, '/').replace(/\.(safetensors|sft|gguf)$/i, '').toLowerCase();
        return (list || []).find(n => norm(n) == norm(name)) ?? null;
    }

    /** A LoRA by the folder and name the project holds; when it is not there any more, by its file name alone, wherever it
     *  lies now (owner 2026-12-25, after moving LoRAs into a subfolder: "do paths need fixing in the save files?"; Swarm does
     *  the same for wildcards). Two LoRAs of that file name in different folders: none is taken, the problem says so. */
    static findLora(list, name, what, problems) {
        let found = VSWorkflow.match(list, name);
        if (found !== null) {
            return found;
        }
        let base = n => `${n}`.replace(/\\/g, '/').split('/').pop().replace(/\.(safetensors|sft|gguf)$/i, '').toLowerCase();
        let same = (list || []).filter(n => base(n) == base(name));
        if (same.length == 1) {
            return same[0];
        }
        problems.push(same.length ? `${what} ${name} is not at that place any more, and ComfyUI on this PC lists its file name in ${same.length} folders (${same.join(', ')}): choose it again in the clip.`
            : `ComfyUI on this PC does not list ${what} ${name}.`);
        return null;
    }

    /** A clip that is a finished video (Source video, a file), not made by H3. */
    static isVideo(clip) {
        return !!clip.initVideo && clip.initVideo.source != 'Previous Clip';
    }

    /** Reads the project's clips. Returns {clips, problems}: problems = everything the workflow cannot do, one line each.
     * seed(i) = clip i's seed; text(i) = its prompt; picture(ref) = the reference's path among the project pictures. own = for the Toolbox's own nodes: these
     * have crossfades too. */
    static collect(doc, parts, seed, text, picture, own = false, only = null) {
        let problems = [], clips = [];
        if ((doc.audioTracks || []).length) {
            problems.push('The project has its own audio tracks.');
        }
        if (parts.segs.some(s => s.kind == 'voice')) {
            problems.push('The prompt has voice sections.');
        }
        let previous = null, previousIndex = -1;
        (doc.clips || []).forEach((clip, i) => {
            let bad = why => problems.push(`Clip ${i + 1}: ${why}`);
            let stages = clip.stages || [];
            if (clip.skipped) {
                return;
            }
            if (only !== null && i != only) {
                previous = clip; // only its join counts
                previousIndex = i;
                return;
            }
            if (own && VSWorkflow.isVideo(clip)) {
                // the video is the clip: nothing of its stages, text or pictures is used
                let join = previous ? previous.boundaryOut || 'cut' : 'cut';
                if (join != 'cut' && join != 'crossfade') bad('has a source video, that cannot continue the clip before: set the join to cut or crossfade');
                clips.push({ index: i, video: clip.initVideo.fileName, text: '', pictures: [], loras: [], seconds: Number(clip.initVideo.lengthSeconds), lock: 0,
                    join, fade: join == 'crossfade' ? Math.round(Number(previous.boundaryOutOverlap ?? 0)) : 0 });
                previous = clip;
                previousIndex = i;
                return;
            }
            let active = stages.map((s, si) => ({ s, si })).filter(x => !x.s.skipped);
            if (active.length != 1) {
                bad(active.length ? `${active.length} stages, the workflow has one per clip` : 'no stage');
                return;
            }
            let { s: stage } = active[0];
            if (!/^MiniMax[\/\\]/i.test(stage.model || '')) bad(`the model ${stage.model || '(none)'} is not a MiniMax H3 model`);
            if (Number(stage.upscale ?? 1) != 1) bad('upscaling');
            if (clip.useSeedVr) bad('SeedVR upscaling');
            if (clip.initVideo) bad(own ? 'the clip before as its source video' : 'a source video');
            if (clip.retake) bad('a retake');
            if (clip.audioOnly) bad('audio only');
            if (clip.uploadedAudio || (clip.audioSource || 'Native') != 'Native') bad('its own audio');
            if (clip.clipLengthFromAudio || clip.clipLengthFromControlNet) bad('a length taken from audio or a control signal');
            if ((clip.icLoras || []).length) bad('IC LoRAs');
            if ((clip.keyframes || []).length) bad('keyframes');
            if ((clip.h3TextEncoder || 'default') != 'default') bad(`the text encoder ${clip.h3TextEncoder}`);
            if ((clip.h3ReferenceImageSize || 'match') != 'match') bad(`the reference image size '${clip.h3ReferenceImageSize}'`);
            if ((clip.refFraming || 'crop') != 'crop') bad(`the reference framing '${clip.refFraming}'`);
            if (Number(stage.h3AttentionWindowSeconds || 0) > 0) bad('an attention window');
            let sparse = stage.useSparseAttentionEnabled && (stage.useSparseAttention || 'None') != 'None' ? stage.useSparseAttention : null;
            if (sparse && !(own && VSWorkflow.SPARSE[sparse])) bad(`sparse attention (${sparse})`);
            if (parts.segs.some(s => s.kind == 'videoclip' && s.idx == i && s.win !== null)) bad('texts for parts of the clip');
            let join = previous ? previous.boundaryOut || 'cut' : null;
            if (join && join != 'continue' && join != 'cut' && !(own && join == 'crossfade')) {
                problems.push(`Clip ${previousIndex + 1}: the join to Clip ${i + 1} is '${join}', the workflow only has 'continue' and 'cut'`);
            }
            let body = text(i);
            if (!body) {
                bad('no text');
            }
            else {
                // H3's own marks for speech stay: <d>...</d>, <scenetrans>, <cutoff> (MiniMax's guide 4.4)
                let tag = body.match(/<(?!Picture \d+>|\/?d>|scenetrans>|cutoff>)[^<>]+>/i);
                let line = body.match(/\b(S\d+(?:\s*,\s*S\d+)*)\s+[^:"“”„\n<>]{1,60}?\s*:\s*(?:\[[^\]\n]*\]\s*)?["“„]/);
                if (line) bad(`a line by ${line[1]} is not written out for H3: ${line[1]} is not in the Speakers list (a clip without fields takes H3's own form)`);
                if (tag) bad(`${tag[0]} in the text, ComfyUI does not know that`);
                if (/[{}]|\/\/|\/\*/.test(body)) bad('{ }, // or /* in the text, ComfyUI would change the text there');
            }
            let pictures = [];
            for (let ref of clip.references || []) {
                let path = ref.kind == 'image' && ref.source == 'Upload' ? picture(ref) : null;
                if (ref.kind != 'image') bad(`a ${ref.kind} reference`);
                else if (ref.source != 'Upload') bad(`a reference taken from ${ref.source}`);
                else if (!path) bad(`the reference ${ref.uploadedMedia?.fileName || ''} is not a project picture`);
                else if (Number(ref.mediaScale ?? 1) != 1) bad('a scaled reference');
                else pictures.push(path);
            }
            if (pictures.length > 9) bad(`${pictures.length} pictures, the workflow takes 9`);
            clips.push({
                index: i, text: body || '', pictures, seconds: Number(clip.duration), model: stage.model,
                loras: (stage.loras || []).filter(l => l.name && l.name != 'None').map(l => ({ name: l.name, weight: Number(l.weight ?? 1) })),
                attention: stage.modelAttentionBackendEnabled ? stage.modelAttentionBackend : null, sparse,
                steps: Number(stage.steps), cfg: Number(stage.cfgScale), sampler: stage.sampler, scheduler: stage.scheduler,
                seed: seed(i),
                // locked frames taken over from the clip before; 0 = a cut, the pack then starts the clip afresh
                lock: join == 'cut' || join == 'crossfade' ? 0 : previous ? VSWorkflow.lockFrames(Number(previous.boundaryOutOverlap ?? 39)) : 39,
                join: join || 'cut', fade: join == 'crossfade' ? Math.round(Number(previous.boundaryOutOverlap ?? 0)) : 0
            });
            previous = clip;
            previousIndex = i;
        });
        if (!clips.length && !problems.length) {
            problems.push('There is no clip to save.');
        }
        clips.forEach((c, k) => {
            let before = clips[k - 1];
            if (k && before.seconds && VSWorkflow.newFrames(before.seconds, k == 1 || !before.lock) + (k > 1 ? before.lock : 0) < c.lock) {
                problems.push(`Clip ${before.index + 1}: shorter than the ${c.lock} frames that the next clip takes over`);
            }
        });
        return { clips, problems };
    }

    /** Puts ComfyUI's own names in place and checks every choice against its lists. lists = {unet, lora, vae, clip, attention, sampler, scheduler}. */
    static resolve(clips, lists, own = false) {
        let problems = [];
        let need = (list, name, what) => {
            let found = VSWorkflow.match(list, name);
            if (found === null) {
                problems.push(`ComfyUI on this PC does not list ${what} ${name}.`);
            }
            return found;
        };
        // The full VAE, as the August films had it; the small int8 one where a PC has only that. The export for the node pack keeps the small one.
        let full = own ? VSWorkflow.match(lists.vae, 'MiniMaxH3/minimax_h3_video_vae_fp16.safetensors') : null;
        let files = {
            clip: need(lists.clip, 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', 'the text encoder'),
            vae: full ?? need(lists.vae, 'MiniMaxH3/minimax_h3_video_vae_int8_convrot.safetensors', 'the video VAE'),
            audioVae: need(lists.vae, 'MiniMaxH3/minimax_h3_audio_vae_fp32.safetensors', 'the audio VAE')
        };
        for (let c of clips.filter(x => !x.video)) {
            c.model = need(lists.unet, c.model, `Clip ${c.index + 1}'s model`);
            for (let l of c.loras) {
                l.name = VSWorkflow.findLora(lists.lora, l.name, `Clip ${c.index + 1}'s LoRA`, problems);
            }
            if (c.attention) need(lists.attention, c.attention, `Clip ${c.index + 1}'s attention`);
            need(lists.sampler, c.sampler, `Clip ${c.index + 1}'s sampler`);
            need(lists.scheduler, c.scheduler, `Clip ${c.index + 1}'s scheduler`);
        }
        return { files, problems };
    }

    /** Swarm's "Use Sparse Attention" as its own ComfyUI node, with Swarm's values (WorkflowGeneratorSteps.cs). */
    static SPARSE = {
        sol: { start_percent: 0.2, end_percent: 1, extra_tokens: 256, selection: 'sol-attn', 'selection.tau': 1.3 },
        topk: { start_percent: 0.2, end_percent: 1, extra_tokens: 256, selection: 'sla', 'selection.keep_percent': 15 },
        vsa: { start_percent: 0, end_percent: 1, extra_tokens: 0, selection: 'vsa', 'selection.keep_percent': 10 }
    };

    /** Frames of the whole clip, the ones taken over from the clip before included. A kept clip knows its own length. */
    static clipFrames(clips, k) {
        let first = k == 0 || !clips[k].lock;
        return clips[k].length ?? VSWorkflow.newFrames(clips[k].seconds, first) + (first ? 0 : clips[k].lock);
    }

    /** Joins that do not fit their clips. The film node refuses them too, but only after all the clips are made. */
    static joinProblems(clips) {
        let problems = [];
        clips.forEach((c, k) => {
            let next = clips[k + 1], frames = VSWorkflow.clipFrames(clips, k);
            if (k && c.join == 'crossfade' && !(c.fade > 0 && c.fade < Math.min(frames, VSWorkflow.clipFrames(clips, k - 1)))) {
                problems.push(`Clip ${clips[k - 1].index + 1}: a crossfade of ${c.fade} frames to Clip ${c.index + 1} is not possible`);
                return;
            }
            let comesIn = k ? c.fade || Math.floor(c.lock / 2) : 0;
            let goes = next ? next.fade || Math.ceil(next.lock / 2) : 0;
            if (comesIn > frames - goes) {
                problems.push(`Clip ${c.index + 1}: too short for the joins on both sides`);
            }
        });
        return problems;
    }

    /** What the film was made with, a line per clip, for the info Swarm saves with it. */
    static filmInfo(clips, shift, files = null) {
        let name = f => f.replace(/\\/g, '/').split('/').pop().replace(/\.safetensors$/i, '');
        let first = clips.find(c => !c.video);
        return clips.map((c, k) => c.video ? [
            `Clip ${c.index + 1}${k ? `: ${c.join}${c.fade ? ` ${c.fade} frames` : ''}` : ''}`, `finished video ${c.video}`, `${c.length} frames`,
            ...(c.of?.length ? [`made of: ${c.of.join(' | ')}`] : [])
        ].join(', ') : [
            `Clip ${c.index + 1}${k ? `: ${c.join}${c.fade || c.lock ? ` ${c.fade || c.lock} frames` : ''}` : ''}`,
            `${VSWorkflow.clipFrames(clips, k)} frames`, `${c.steps} steps`, `CFG ${c.cfg}`, `${c.sampler} + ${c.scheduler}`, `shift ${shift}`, `seed ${c.seed}`,
            name(c.model), c.loras.map(l => `LoRA ${name(l.name)} ${l.weight}`).join(', ') || 'no LoRA', ...(c.attention ? [`attention ${c.attention}`] : []), ...(c.sparse ? [`sparse attention ${c.sparse}`] : []),
            ...(c.start ? [`starts with ${c.crop ? `a part of the picture (${c.crop.width} × ${c.crop.height} at ${c.crop.x}, ${c.crop.y})` : 'the picture itself'}`] : []), ...(files && c == first ? [`VAE ${name(files.vae)}`] : [])
        ].join(', '));
    }

    /** The film as ComfyUI runs it (its API form), with ComfyUI's and Swarm's own nodes and the Toolbox's three (ComfyNodes/toolbox_h3):
     * every clip, each 'continue' locked to the end of the one before, then the film. Swarm runs it itself, so progress, moving preview,
     * Interrupt, saving and the Star are Swarm's. o = as for build(). With o.folder only one clip is made and kept in that folder; o.from = the
     * folder of the kept clip that it goes on from, o.fromVideo = the part of it that is used, when it is a finished video:
     * {first, length}. A clip with .video is a finished video too, .folder = where it is kept. */
    static film(o) {
        let nodes = {}, made = {}, id = 100; // Swarm takes 1-99 (but 9) and 50000+ for intermediate results
        let add = (type, inputs) => {
            nodes[++id] = { class_type: type, inputs };
            return [`${id}`, 0];
        };
        let once = (type, inputs) => made[`${type}${JSON.stringify(inputs)}`] ??= add(type, inputs);
        let clip = add('CLIPLoader', { clip_name: o.files.clip, type: 'minimax', device: 'default' });
        let vae = add('VAELoader', { vae_name: o.files.vae });
        let audioVae = add('VAELoader', { vae_name: o.files.audioVae });
        let videoEnd = (folder, c, frames) => add('ToolboxH3VideoEnd', { vae, audio_vae: audioVae, folder, first: c.first, count: c.length, frames });
        let before = !o.from ? null : o.fromVideo ? videoEnd(o.from, o.fromVideo, o.clips[0].lock)
            : add('ToolboxH3Load', { folder: o.from }), list = null;
        if (o.folder) {
            add('ToolboxH3Begin', { folder: o.folder });
        }
        o.clips.forEach((c, k) => {
            if (c.video) {
                list = add('ToolboxH3Video', { folder: c.folder, first: c.first, count: c.length, join: c.join, overlap: c.fade, ...(list ? { before: list } : {}) });
                before = o.clips[k + 1]?.lock ? videoEnd(c.folder, c, o.clips[k + 1].lock) : null;
                return;
            }
            let model = once('UNETLoader', { unet_name: c.model, weight_dtype: 'default' });
            model = once('MiniMaxH3SigmaShift', { model, shift_video: o.shift, shift_audio: 3 });
            for (let l of c.loras) {
                model = once('LoraLoaderModelOnly', { model, lora_name: l.name, strength_model: l.weight });
            }
            if (c.attention) {
                model = once('ModelAttentionBackend', { model, attention: c.attention });
            }
            if (c.sparse) {
                model = once('BlockSparseAttention', { model, ...VSWorkflow.SPARSE[c.sparse] });
            }
            let inputs = { clip, vae, audio_vae: audioVae, prompt: c.text, width: o.width, height: o.height, length: VSWorkflow.clipFrames(o.clips, k), ref_image_size: 'match' };
            let load = r => {
                let image = once('LoadImage', { image: o.pictures[c.pictures[r]] });
                return c.crop && r == 0 ? once('ImageCrop', Object.assign({ image }, c.crop)) : image;
            };
            // cut to the film's shape first: H3's nodes would stretch it
            let first = c.start ? once('ImageScale', { image: load(0), upscale_method: 'lanczos', width: o.width, height: o.height, crop: 'center' }) : null;
            let positive;
            if (first && c.pictures.length == 1) {
                // H3's own image-to-video form: the picture is the first frame, and <Picture 1> in the text means it
                positive = add('MiniMaxH3ImageToVideo', { clip, vae, prompt: c.text, width: o.width, height: o.height, length: inputs.length, first_frame: first });
            }
            else {
                c.pictures.forEach((p, r) => inputs[`ref_images.ref_image_${r}`] = load(r));
                positive = add('MiniMaxH3ReferenceToVideo', inputs);
            }
            let latent = [positive[0], 1];
            if (first && c.pictures.length > 1) {
                positive = add('SwarmMiniMaxH3AddKeyframes', { vae, latent, conditioning: positive, first_frame: first });
            }
            if (o.soundOf) {
                // only the sound is made: the kept version's picture is locked, and so is the sound it took over from the clip before
                latent = add('ToolboxH3NewSound', { latent, kept: add('ToolboxH3Load', { folder: o.soundOf }), lock: c.lock || 0 });
            }
            else if (before && c.lock) {
                latent = add('ToolboxH3Continue', { latent, previous: before, frames: c.lock });
            }
            before = add('SwarmKSampler', {
                model, positive, negative: once('CLIPTextEncode', { clip, text: o.negative }), latent_image: latent,
                noise_seed: c.seed, steps: c.steps, cfg: c.cfg, sampler_name: c.sampler, scheduler: c.scheduler,
                start_at_step: 0, end_at_step: 10000, var_seed: 0, var_seed_strength: 0, sigma_max: -1, sigma_min: -1, rho: 7,
                add_noise: 'enable', return_with_leftover_noise: 'disable', previews: 'animate', tile_sample: false, tile_size: 1024
            });
            if (!o.folder) {
                list = add('ToolboxH3Clip', { latent: before, join: c.join, overlap: c.fade || c.lock, ...(list ? { before: list } : {}) });
            }
        });
        if (o.folder) {
            nodes['9'] = { class_type: 'ToolboxH3Keep', inputs: { latent: before, vae, audio_vae: audioVae, folder: o.folder, crf: 19 } };
            return nodes;
        }
        nodes['9'] = { class_type: 'ToolboxH3Film', inputs: { clips: list, vae, audio_vae: audioVae, crf: 19, sound: o.sound !== false } };
        return nodes;
    }

    /** The film from kept clips: nothing is made anew. o = {clips, folders, files}. */
    static keptFilm(o) {
        let nodes = {}, id = 100;
        let add = (type, inputs) => {
            nodes[++id] = { class_type: type, inputs };
            return [`${id}`, 0];
        };
        let vae = add('VAELoader', { vae_name: o.files.vae });
        let audioVae = add('VAELoader', { vae_name: o.files.audioVae });
        let list = null;
        o.clips.forEach((c, k) => {
            if (c.video) {
                list = add('ToolboxH3Video', { folder: o.folders[k], first: c.first, count: c.length, join: c.join, overlap: c.fade, ...(list ? { before: list } : {}) });
                return;
            }
            let latent = add('ToolboxH3Load', { folder: o.folders[k] });
            list = add('ToolboxH3Clip', { latent, join: c.join, overlap: c.fade || c.lock, ...(list ? { before: list } : {}) });
        });
        nodes['9'] = { class_type: 'ToolboxH3Film', inputs: { clips: list, vae, audio_vae: audioVae, crf: 19, sound: o.sound !== false, ...(o.preview ? { preview_folder: o.preview.folder, preview_name: o.preview.name } : {}) } };
        return nodes;
    }

    /** The workflow as ComfyUI saves it. o = {clips, files, pictures: {path: name in ComfyUI's input folder}, width, height, shift, negative}. */
    static build(o) {
        let nodes = [], links = [], n = o.clips.length;
        let add = (type, pos, size, widgets, ins, outs, title) => {
            let node = {
                id: nodes.length + 1, type, pos, size, flags: {}, order: nodes.length, mode: 0,
                inputs: ins.map(([name, t]) => Object.assign({ name, type: t, link: null }, type.startsWith('H3Studio') ? { shape: 7 } : {})),
                outputs: outs.map(([name, t]) => ({ name, type: t, links: [] })),
                properties: { 'Node name for S&R': type }, widgets_values: widgets
            };
            if (title) {
                node.title = title;
            }
            nodes.push(node);
            return node;
        };
        let link = (from, out, to, name) => {
            let at = to.inputs.findIndex(i => i.name == name);
            let id = links.length + 1;
            to.inputs[at].link = id;
            from.outputs[out].links.push(id);
            links.push([id, from.id, out, to.id, at, to.inputs[at].type]);
        };
        // left column: loaders, then the LoRAs, then the pictures
        let y = -1500;
        let left = (type, height, widgets, ins, outs, title) => {
            let node = add(type, [-900, y], [400, height], widgets, ins, outs, title);
            y += height + 50;
            return node;
        };
        let model = [['model', 'MODEL']], modelOut = [['MODEL', 'MODEL']];
        let clipNode = left('CLIPLoader', 110, [o.files.clip, 'minimax', 'default'], [], [['CLIP', 'CLIP']]);
        let vae = left('VAELoader', 60, [o.files.vae], [], [['VAE', 'VAE']], 'Video VAE');
        let audioVae = left('VAELoader', 60, [o.files.audioVae], [], [['VAE', 'VAE']], 'Audio VAE');
        let made = {};
        let once = (key, make) => made[key] ??= make();
        let modelFor = c => {
            let key = c.model;
            let node = once(key, () => {
                let unet = left('UNETLoader', 90, [c.model, 'default'], [], modelOut);
                let shift = left('MiniMaxH3SigmaShift', 90, [o.shift, 3], model, modelOut);
                link(unet, 0, shift, 'model');
                return shift;
            });
            for (let [li, l] of c.loras.entries()) {
                let chain = d => JSON.stringify([d.model, d.loras.slice(0, li + 1)]);
                let used = o.clips.filter(d => d.loras.length > li && chain(d) == chain(c)).map(d => d.index + 1).join(', ');
                key += `|${l.name}:${l.weight}`;
                let before = node;
                node = once(key, () => {
                    let lora = left('LoraLoaderModelOnly', 90, [l.name, l.weight], model, modelOut, `LoRA for clip ${used}`);
                    link(before, 0, lora, 'model');
                    return lora;
                });
            }
            if (c.attention) {
                let before = node;
                node = once(`${key}|attention ${c.attention}`, () => {
                    let att = left('ModelAttentionBackend', 60, [c.attention], model, modelOut);
                    link(before, 0, att, 'model');
                    return att;
                });
            }
            return node;
        };
        let models = o.clips.map(modelFor);
        let pictures = {};
        for (let path of new Set(o.clips.flatMap(c => c.pictures))) {
            pictures[path] = left('LoadImage', 340, [o.pictures[path], 'image'], [], [['IMAGE', 'IMAGE'], ['MASK', 'MASK']]);
        }
        let clipOuts = [['model (passthrough)', 'MODEL'], ['clip (passthrough)', 'CLIP'], ['vae (passthrough)', 'VAE'], ['audio_vae (passthrough)', 'VAE'],
            ['latent (for next segment)', 'LATENT'], ['Video frames', 'IMAGE'], ['Audio', 'AUDIO'], ['video (AV combined)', 'VIDEO']];
        let segments = o.clips.map((c, k) => {
            let refs = Array.from({ length: Math.min(9, c.pictures.length + 1) }, (_, r) => [`ref_images.ref_image_${r}`, 'IMAGE']);
            let node = add('H3StudioContextKSampler', [-400 + 480 * k, -1500], [430, 1300],
                [c.text, o.negative, k + 1, c.seconds, o.width, o.height, c.seed, 'fixed', c.steps, c.cfg, c.sampler, c.scheduler, c.lock, ''],
                [['model', 'MODEL'], ['clip', 'CLIP'], ['vae', 'VAE'], ['audio_vae', 'VAE'], ['context_latent', 'LATENT'], ['first_frame', 'IMAGE'], ['last_frame', 'IMAGE'], ...refs],
                clipOuts, `Clip ${c.index + 1}`);
            link(models[k], 0, node, 'model');
            link(clipNode, 0, node, 'clip');
            link(vae, 0, node, 'vae');
            link(audioVae, 0, node, 'audio_vae');
            c.pictures.forEach((p, r) => link(pictures[p], 0, node, `ref_images.ref_image_${r}`));
            return node;
        });
        let timeline = add('H3StudioTimeline', [-400, -140], [Math.max(1694, 480 * n), 554], [false, ''],
            Array.from({ length: n + 1 }, (_, k) => [`segs.seg_${k}`, 'LATENT']), [['latent (all segments → assembler)', 'LATENT']]);
        let join = add('H3StudioAssemble', [-400 + 480 * n + 40, -1500], [420, 460], [true, true, 'h3_studio/final', 18, n, ''],
            [['vae', 'VAE'], ['audio_vae', 'VAE'], ['timeline_latent', 'LATENT']],
            [['Video frames', 'IMAGE'], ['Audio', 'AUDIO'], ['video latent', 'LATENT'], ['audio latent', 'LATENT'], ['video (AV combined)', 'VIDEO']], 'Joins and saves the video');
        segments.forEach((s, k) => {
            if (k) {
                link(segments[k - 1], 4, s, 'context_latent');
            }
            link(s, 4, timeline, `segs.seg_${k}`);
        });
        link(vae, 0, join, 'vae');
        link(audioVae, 0, join, 'audio_vae');
        link(timeline, 0, join, 'timeline_latent');
        return { id: crypto.randomUUID?.() ?? `vsp-${Date.now()}`, revision: 0, last_node_id: nodes.length, last_link_id: links.length, nodes, links, groups: [], config: {}, extra: {}, version: 0.4 };
    }
}
