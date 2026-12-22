/**
 * Model downloader file names (owner 2026-12-22: "the model downloader in swarm invents names", "there is no way to GET the
 * file's name", "Build it").
 * For a Civitai link Swarm's downloader fills "Save as" with "<model title> - <version name>" (utiltab.js) - every time it loads
 * the link, the version or a file picked in the File list - so all files of one version get the same made-up name. After each
 * such load the toolbox puts the picked file's own name (without .safetensors / .gguf) into "Save as" instead. Typing in
 * "Save as" afterwards is left alone.
 */
(() => {
    let hook = () => {
        if (typeof modelDownloader == 'undefined' || !modelDownloader?.getCivitaiMetadata) {
            setTimeout(hook, 500);
            return;
        }
        let dl = modelDownloader;
        let original = dl.getCivitaiMetadata;
        dl.getCivitaiMetadata = function (id, versId, callback, ...rest) {
            let wrapped = (rawData, rawVersion, metadata, modelType, url, ...more) => {
                let before = dl.name.value;
                let result = callback(rawData, rawVersion, metadata, modelType, url, ...more);
                // only the downloader's own loads set "Save as"; other callers of this lookup (model metadata scans) leave it as it was
                if (rawVersion && dl.name.value != before) {
                    let files = rawVersion.files || [];
                    let picked = dl.fileWrap.style.display != 'none' && dl.fileSelect.value
                        ? files.find(f => `${f.id}` == dl.fileSelect.value)
                        : files.find(f => url && (f.downloadUrl == url || `${f.downloadUrl}#.gguf` == url)) || files[0];
                    if (picked?.name) {
                        dl.name.value = picked.name.replace(/\.(safetensors|sft|gguf)$/i, '');
                        dl.nameInput();
                    }
                    else {
                        showError('Toolbox: Civitai sent no file name for this download - "Save as" keeps Swarm\'s name.');
                    }
                }
                return result;
            };
            return original.call(this, id, versId, wrapped, ...rest);
        };
    };
    hook();
})();
