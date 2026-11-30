import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import authRoutes from '../src/routes/authRoutes.js';
import User from '../src/models/User.js';

const dbName = `single_active_replica_${randomUUID().replaceAll('-', '')}`;
let replicaSet;
let servers = [];

const startApp = async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', authRoutes);
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({
    status: 'error',
    code: error.code,
    message: error.message,
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
};

const request = async (baseUrl, path, { method = 'GET', token, body } = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { response, json: await response.json() };
};

test.before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = `replica-access-${randomUUID()}`;
  process.env.JWT_REFRESH_SECRET = `replica-refresh-${randomUUID()}`;
  process.env.AUTH_SESSION_ENFORCEMENT_STUDENTS = 'true';
  process.env.AUTH_REFRESH_ROTATION = 'true';
  replicaSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, ip: '127.0.0.1', dbName },
  });
  await mongoose.connect(replicaSet.getUri(dbName), { serverSelectionTimeoutMS: 5000, autoIndex: true });
  await User.init();
  await User.create({
    email: 'replica-session@test.local',
    password: 'password123',
    fullName: 'Replica Session',
    role: 'student',
    status: 'active',
    isActive: true,
  });
});

test.after(async () => {
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  await mongoose.disconnect();
  if (replicaSet) await replicaSet.stop();
});

test('two app instances share MongoDB session authority', async () => {
  const firstBaseUrl = await startApp();
  const secondBaseUrl = await startApp();
  const first = await request(firstBaseUrl, '/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'replica-session@test.local', password: 'password123' },
  });
  assert.equal(first.response.status, 200);

  const second = await request(secondBaseUrl, '/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'replica-session@test.local', password: 'password123' },
  });
  assert.equal(second.response.status, 200);

  const oldDevice = await request(firstBaseUrl, '/api/v1/auth/me', { token: first.json.data.accessToken });
  const newDevice = await request(secondBaseUrl, '/api/v1/auth/me', { token: second.json.data.accessToken });
  assert.equal(oldDevice.response.status, 401);
  assert.equal(oldDevice.json.code, 'SESSION_REPLACED');
  assert.equal(newDevice.response.status, 200);
});
