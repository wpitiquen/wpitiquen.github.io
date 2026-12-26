'use strict';
// The starter layout (written by scripts/make-starter.js). Always re-validated before use.
const { cleanContent } = require('./content');
const starter = () => cleanContent(JSON.parse(JSON.stringify(require('./starter.json'))));
module.exports = { starter };
