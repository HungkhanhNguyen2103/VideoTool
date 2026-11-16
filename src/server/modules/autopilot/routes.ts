import { Router } from 'express';
import { AutoProduceRequestSchema } from '../../../contracts/autopilot';
import { listAutopilotRuns, startAutoProduce } from './service';

export const autopilotRouter = Router();

autopilotRouter.post('/produce', async (req, res) => {
  const request = AutoProduceRequestSchema.parse(req.body ?? {});
  res.status(201).json(await startAutoProduce(request));
});

autopilotRouter.get('/runs', async (req, res) => {
  const limit = Number(req.query.limit);
  res.json(await listAutopilotRuns(Number.isInteger(limit) && limit > 0 ? limit : 100));
});
