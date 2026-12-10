const controller = require('./assets.controller');
const { authenticate } = require('../../access');
const { refuseAdmin } = require('../../middleware/roles');
module.exports = function registerRoutes(app) {
    app.get('/api/assets/link', authenticate, refuseAdmin, controller.getAssetLink);
    app.get(['/models/*', '/videos/*', '/resources/*', '/thumbnails/*', '/captions/*'], authenticate, refuseAdmin, controller.getTeachingAsset);
};
