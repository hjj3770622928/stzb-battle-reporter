/**
 * 统一错误处理中间件
 * 所有路由抛出/next 的错误最终汇聚到这里，输出 JSON 错误响应。
 */
'use strict';

// eslint-disable-next-line no-unused-vars
module.exports = function errorHandler(err, req, res, next) {
  console.error(`[${req.method} ${req.originalUrl}]`, err.message);
  res.status(err.status || 500).json({ error: err.message || '服务器内部错误' });
};
