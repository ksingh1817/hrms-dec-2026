// import 'dotenv/config';

// const isProd = process.env.NODE_ENV === 'production';

// if (isProd && (!process.env.JWT_ACCESS_SECRET || !process.env.JWT_REFRESH_SECRET)) {
//   throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production.');
// }

// export const env = {
//   nodeEnv: process.env.NODE_ENV || 'development',
//   isProd,
//   port: Number(process.env.PORT || 5000),
//   clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
//   databaseUrl: process.env.DATABASE_URL || '',
//   jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'hrms-dev-access-secret-key-2026-change-me',
//   jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'hrms-dev-refresh-secret-key-2026-change-me',
//   jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
//   jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
// };



import 'dotenv/config';

const isProd = process.env.NODE_ENV === 'production';

const accessSecret = process.env.JWT_ACCESS_SECRET;
const refreshSecret = process.env.JWT_REFRESH_SECRET;

if (isProd) {
  if (!accessSecret || !refreshSecret) {
    throw new Error(
      'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production.'
    );
  }

  if (accessSecret.length < 32 || refreshSecret.length < 32) {
    throw new Error(
      'JWT secrets must be at least 32 characters long.'
    );
  }

  if (accessSecret === refreshSecret) {
    throw new Error(
      'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.'
    );
  }
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd,
  port: Number(process.env.PORT || 5000),
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL || '',
  jwtAccessSecret: accessSecret || 'hrms-dev-access-secret-key-2026-change-me',
  jwtRefreshSecret: refreshSecret || 'hrms-dev-refresh-secret-key-2026-change-me',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
};
