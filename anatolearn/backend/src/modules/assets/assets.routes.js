const controller = require('./assets.controller');
const { authenticate } = require('../../access');
module.exports = function registerRoutes(app) {
    app.get('/api/assets/link', authenticate, controller.getAssetLink);
    app.get(['/models/*', '/videos/*', '/resources/*', '/thumbnails/*', '/captions/*'], authenticate, controller.getTeachingAsset);
};
