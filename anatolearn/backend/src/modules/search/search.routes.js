const controller = require('./search.controller');
const { authenticate } = require('../../access');
const { refuseAdmin } = require('../../middleware/roles');
module.exports = function registerRoutes(app) {
    app.get('/api/search', authenticate, refuseAdmin, controller.search);
};
