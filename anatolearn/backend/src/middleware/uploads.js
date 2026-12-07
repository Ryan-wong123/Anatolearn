const path = require('path');
const multer = require('multer');
const { randomUUID } = require('crypto');
const storage = require('../storage');
function cleanupFailedUpload(req, res, next) {
    res.once('finish', () => {
        if (res.statusCode < 400) return;
        for (const file of Object.values(req.files || {}).flat())
            void storage.discardUpload(file);
        if (req.file)
            void storage.discardUpload(req.file);
    });
    next();
}
const uploadVideoAndCaptions = multer({
    storage: storage.stagingStorage(
        (file) => path.extname(file.originalname).toLowerCase() === '.vtt' ? 'captions' : 'videos',
        (file) => { const ext = path.extname(file.originalname).toLowerCase(); return `${ext === '.vtt' ? 'captions' : 'video'}-${randomUUID()}${ext}`; }),
    limits: { fileSize: 200 * 1024 * 1024, files: 2, fields: 20, fieldSize: 64 * 1024 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const accepted = file.fieldname === 'video' ? ['.mp4', '.webm'].includes(ext) : file.fieldname === 'captions' && ext === '.vtt';
        cb(accepted ? null : new Error(file.fieldname === 'video' ? 'Only .mp4 and .webm files are allowed' : 'Only .vtt WebVTT caption files are allowed'), accepted);
    },
}).fields([{ name: 'video', maxCount: 1 }, { name: 'captions', maxCount: 1 }]);
// What to tell a teacher whose model file cannot be uploaded: the supported formats first, then what to do with this one.
const MODEL_FORMATS_MESSAGE = 'Only GLB, self-contained glTF, OBJ and USDZ files are allowed.';
const ARCHIVES = ['.zip', '.rar', '.7z', '.tar', '.gz'];
const OTHER_3D_FORMATS = ['.fbx', '.blend', '.dae', '.stl', '.ply', '.3ds', '.step', '.stp', '.max', '.c4d', '.ma', '.mb', '.abc', '.x3d', '.wrl'];
function unsupportedModelMessage(ext) {
    if (ext === '.uasset') return `${MODEL_FORMATS_MESSAGE} Export Unreal .uasset files to GLB first.`;
    if (ARCHIVES.includes(ext))
        return `${MODEL_FORMATS_MESSAGE} A zipped bundle cannot be uploaded. For a model downloaded from Sketchfab, choose the glTF download that gives a single .glb file (or the OBJ) and upload that file, or unzip the bundle and upload the .glb or .obj inside it.`;
    if (OTHER_3D_FORMATS.includes(ext))
        return `${MODEL_FORMATS_MESSAGE} Files in ${ext} format must be exported to GLB from the program that made them first (Blender, Maya and most 3D tools export GLB directly).`;
    return `${MODEL_FORMATS_MESSAGE} Export the model to GLB first.`;
}
const modelStorage = storage.stagingStorage(
    () => "models/anatomy",
    (file) => `model-${randomUUID()}${path.extname(file.originalname).toLowerCase()}`);
const uploadModel = multer({
    storage: modelStorage,
    limits: { fileSize: 200 * 1024 * 1024, files: 1, fields: 20, fieldSize: 64 * 1024 }, // 200MB
    fileFilter: (req, file, cb) => {
        const allowed = [".glb", ".gltf", ".obj", ".usdz"];
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowed.includes(ext)) {
            cb(null, true);
        }
        else {
            cb(new Error(unsupportedModelMessage(ext)));
        }
    },
});
const resourceStorage = storage.stagingStorage(
    () => "resources",
    (file) => `resource-${randomUUID()}${path.extname(file.originalname).toLowerCase()}`);
const uploadResource = multer({
    storage: resourceStorage,
    limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 20, fieldSize: 64 * 1024 }, // 50MB
    fileFilter: (req, file, cb) => {
        const allowed = [".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg", ".webp"];
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowed.includes(ext)) {
            cb(null, true);
        }
        else {
            cb(new Error("Only PDF, DOC/DOCX, PNG, JPEG and WebP files are allowed"));
        }
    },
});
module.exports = { uploadModel, uploadVideoAndCaptions, uploadResource, cleanupFailedUpload };
