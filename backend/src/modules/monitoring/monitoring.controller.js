const service = require('./monitoring.service');

async function overview(req, res, next) {
  try {
    res.json({ data: await service.overview(req) });
  } catch (err) {
    next(err);
  }
}

async function sessions(req, res, next) {
  try {
    res.json({ data: await service.sesiones(req) });
  } catch (err) {
    next(err);
  }
}

async function kvm(req, res, next) {
  try {
    res.json({ data: await service.abrirKvm(req, req.params.id) });
  } catch (err) {
    next(err);
  }
}

module.exports = { overview, sessions, kvm };
