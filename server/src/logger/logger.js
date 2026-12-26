import pino from 'pino';

export const logger = pino({
  level: 'info',
  ignore: ['pid', 'hostname'],
});

