'use strict';
const { cleanContent, defaultContent } = require('./content');
function starter() { return cleanContent(defaultContent()); }
module.exports = { starter };
