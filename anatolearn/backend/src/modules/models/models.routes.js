const controller = require('./models.controller');
const { authenticate } = require('../../access');
const { manage } = require('../../middleware/ownership');
const { requireTeacher, refuseAdmin } = require('../../middleware/roles');
const { uploadModel, cleanupFailedUpload } = require('../../middleware/uploads');
const { enforceQuota } = require('../../quota');
module.exports = function registerRoutes(app) {
    app.patch('/api/models/:id/download-permission', authenticate, requireTeacher, manage('models'), controller.setDownloadPermission);
    app.get("/api/models", authenticate, refuseAdmin, controller.listModels);
    app.get("/api/models/:id", authenticate, refuseAdmin, controller.getModel);
    app.post("/api/models/upload", authenticate, requireTeacher, enforceQuota, uploadModel.single("model"), cleanupFailedUpload, controller.uploadModel);
    app.delete("/api/models/:id", authenticate, requireTeacher, manage('models'), controller.deleteModel);
    app.patch("/api/models/:id/publish", authenticate, requireTeacher, manage('models'), controller.setPublication);
    app.patch("/api/models/:id/neutral-view", authenticate, requireTeacher, manage('models'), controller.saveNeutralView);
    app.put("/api/models/:id", authenticate, requireTeacher, manage('models'), controller.updateModel);
    app.get("/api/models/:id/download", authenticate, refuseAdmin, controller.downloadModel);
    app.patch("/api/models/:id/thumbnail", authenticate, requireTeacher, manage('models'), controller.saveThumbnail);
};
