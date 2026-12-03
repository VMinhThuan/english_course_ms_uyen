import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '../..');
const backendRoot = path.join(projectRoot, 'backend');
const frontendRoot = path.join(projectRoot, 'frontend');
const backendRequire = createRequire(path.join(backendRoot, 'package.json'));
const frontendRequire = createRequire(path.join(frontendRoot, 'package.json'));
const { MongoMemoryServer } = backendRequire('mongodb-memory-server');
const mongoose = backendRequire('mongoose');
const { chromium } = frontendRequire('playwright');

const evidenceDir = path.join(projectRoot, 'tmp/evidence/release-verification');
const viewportMatrix = [
  [1920, '1920'],
  [1440, '1440'],
  [1024, '1024'],
  [768, '768'],
  [390, '390'],
];
const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
let mongoServer;
let backendServer;
let viteProcess;
let browser;
let originalCwd = process.cwd();
let isolatedRoot;
let apiUrl;
let uiUrl;
let studentTarget;
const consoleErrors = [];
const pageErrors = [];
const failedApiResponses = [];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    server.close((error) => (error ? reject(error) : resolve(port)));
  });
});
const waitForHttp = async (url, child, outputRef) => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 15000) {
    if (child?.exitCode !== null && child?.exitCode !== undefined) {
      throw new Error(`Vite exited: ${outputRef.value.slice(-1000)}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await wait(100);
  }
  throw new Error(`Timed out waiting for ${url}`);
};

const addRows = (rows, groupName, count, status = 'active', aliases = []) => {
  for (let index = 0; index < count; index += 1) {
    rows.push({ groupName: aliases[index % aliases.length] || groupName, status });
  }
};

async function seedFixtures() {
  const [{ default: User }, { default: ExerciseSubmission }, { default: Part1Dictation }, { default: VocabularyDictation }, { default: HardWordsDictation }, { default: Part2ChallengeQuestion }, { default: GrammarExerciseQuestion }] = await Promise.all([
    import(pathToFileURL(path.join(backendRoot, 'src/models/User.js'))),
    import(pathToFileURL(path.join(backendRoot, 'src/models/ExerciseSubmission.js'))),
    import(pathToFileURL(path.join(backendRoot, 'src/models/Part1Dictation.js'))),
    import(pathToFileURL(path.join(backendRoot, 'src/models/VocabularyDictation.js'))),
    import(pathToFileURL(path.join(backendRoot, 'src/models/HardWordsDictation.js'))),
    import(pathToFileURL(path.join(backendRoot, 'src/models/Part2ChallengeQuestion.js'))),
    import(pathToFileURL(path.join(backendRoot, 'src/models/GrammarExerciseQuestion.js'))),
  ]);

  const admin = await User.create({
    email: `release-admin-${unique}@example.test`, username: `releaseadmin${unique.replace(/\D/g, '').slice(-8)}`,
    password: 'ReleaseAudit!2026', fullName: 'Release Audit Admin', role: 'admin', status: 'active', isActive: true,
  });
  const rows = [];
  addRows(rows, '1', 1, 'pending', ['1']);
  addRows(rows, '25', 1, 'active', ['Toeic 25']);
  addRows(rows, '39', 1, 'active', ['nhóm 39']);
  addRows(rows, '41', 2, 'pending', ['41']);
  addRows(rows, '43', 1, 'pending', ['nhóm 43']);
  addRows(rows, '45', 14, 'active', ['45', 'NHÓM 45', 'Nhóm 45', 'TOEIC 45', 'Nhóm toeic 45']);
  addRows(rows, '46', 15, 'active', ['46', 'TOEIC 46', 'Nhóm 46', 'Toeic 46', 'nhóm 46']);
  addRows(rows, '46', 1, 'suspended', ['nhóm 46']);
  addRows(rows, '47', 6, 'active', ['47', 'lớp 47', 'Nhóm 47', 'LỚP 47']);
  addRows(rows, '47', 1, 'suspended', ['Nhóm Lớp 47']);
  addRows(rows, '48', 12, 'active', ['TOEIC 48', '48', 'Nhóm 48 TOEIC', 'Nhóm 48']);
  addRows(rows, '48', 1, 'pending', ['NHÓM LỚP 48']);
  addRows(rows, '50', 13, 'active', ['Nhóm 50', '50', 'Nhóm TOEIC 50', 'Nhóm Toeic 50']);
  addRows(rows, '51', 8, 'active', ['Nhóm 51']);
  addRows(rows, '51', 1, 'suspended', ['51']);
  addRows(rows, 'Lớp Demo Gamification', 1, 'active');
  addRows(rows, 'Lớp TOEIC 500 Cơ bản', 1, 'suspended');
  addRows(rows, 'Lớp TOEIC 650+ K42', 2, 'suspended');
  addRows(rows, 'Nhóm 47 Toiec', 1, 'active');
  addRows(rows, 'TOEIC 46 đã nghỉ học', 1, 'active');
  addRows(rows, 'toeic40', 1, 'active');
  addRows(rows, 'Toeic', 1, 'pending');
  addRows(rows, 'Toiec 47', 1, 'pending');
  addRows(rows, 'test kiểm soát học viên', 1, 'active');
  addRows(rows, '', 42, 'active');
  addRows(rows, '', 15, 'pending');
  addRows(rows, '', 24, 'suspended');
  addRows(rows, '', 14, 'active');
  addRows(rows, '11', 1, 'rejected');
  addRows(rows, '', 11, 'rejected');
  assert.equal(rows.length, 195);

  const students = await User.create(rows.map((row, index) => ({
    email: `release-student-${String(index + 1).padStart(3, '0')}-${unique}@example.test`,
    username: `relstudent${String(index + 1).padStart(3, '0')}${unique.replace(/\D/g, '').slice(-5)}`,
    password: 'ReleaseStudent!2026', fullName: `Release Student ${String(index + 1).padStart(3, '0')}`,
    role: 'student', groupName: row.groupName, status: row.status, isActive: row.status !== 'suspended',
    approvedAt: row.status === 'active' ? new Date() : undefined, approvedBy: row.status === 'active' ? admin._id : undefined,
    suspendedAt: row.status === 'suspended' ? new Date() : undefined,
  })));
  studentTarget = students.find((student) => student.groupName === '45');
  assert.ok(studentTarget);

  const answer = [{ text: 'answer one', translation: '', order: 1 }, { text: 'answer two', translation: '', order: 2 }];
  const [part1, vocabulary, hardWords] = await Promise.all([
    Part1Dictation.create({ title: 'Release Part 1 Subexercise', audioUrl: 'https://example.test/part1.mp3', answers: answer, isVisible: true, createdBy: admin._id }),
    VocabularyDictation.create({ title: 'Release Vocabulary Subexercise', sourceKey: `release-vocab-${unique}`, testNumber: 1, sectionNumber: 1, answers: answer, isVisible: true, createdBy: admin._id }),
    HardWordsDictation.create({ title: 'Release Hard Words Subexercise', sourceKey: `release-hard-${unique}`, testNumber: 1, sectionNumber: 1, answers: answer, isVisible: true, createdBy: admin._id }),
  ]);
  await Promise.all([
    Part2ChallengeQuestion.create({ number: 1, questionText: 'Release Part 2 question', choices: [{ letter: 'A', text: 'Yes' }, { letter: 'B', text: 'No' }, { letter: 'C', text: 'Maybe' }], correctAnswer: 'A', script: 'Script', translation: 'Dịch', isVisible: true }),
    GrammarExerciseQuestion.create({ exerciseType: 'tense-classification', number: 1, prompt: 'Release grammar question', answer: 'present', isVisible: true }),
    GrammarExerciseQuestion.create({ exerciseType: 'active-to-passive', number: 1, prompt: 'Release passive question', answer: 'The work is done.', isVisible: true }),
  ]);
  const question = (prompt, submittedAnswer, correctAnswer, isCorrect) => ({ prompt, submittedAnswer, correctAnswer, isCorrect, status: isCorrect ? 'correct' : 'incorrect' });
  await ExerciseSubmission.create([
    { _id: `release-${unique}-one`, student: studentTarget._id, clientSubmissionId: `release-client-one-${unique}`, exerciseType: 'part1-dictation', sourceId: part1._id, sourceTitle: part1.title, submittedAt: new Date(Date.now() - 3600000), total: 2, correctCount: 1, incorrectCount: 1, score: 1, duration: 42, questions: [question('First question', 'one', 'one', true), question('Second question', 'wrong', 'two', false)] },
    { _id: `release-${unique}-two`, student: studentTarget._id, clientSubmissionId: `release-client-two-${unique}`, exerciseType: 'part1-dictation', sourceId: part1._id, sourceTitle: part1.title, submittedAt: new Date(), total: 2, correctCount: 2, incorrectCount: 0, score: 2, duration: null, questions: [question('First question', 'one', 'one', true), question('Second question', 'two', 'two', true)] },
  ]);
  return { admin, target: studentTarget };
}

async function startVite(port) {
  const output = { value: '' };
  const viteScript = path.join(frontendRoot, 'node_modules/vite/bin/vite.js');
  viteProcess = spawn(process.execPath, [viteScript, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: frontendRoot,
    env: { ...process.env, NODE_ENV: 'test', CI: 'true', VITE_API_URL: `${apiUrl}/api/v1` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  viteProcess.stdout.on('data', (chunk) => { output.value = (output.value + chunk.toString()).slice(-3000); });
  viteProcess.stderr.on('data', (chunk) => { output.value = (output.value + chunk.toString()).slice(-3000); });
  uiUrl = `http://127.0.0.1:${port}`;
  await waitForHttp(uiUrl, viteProcess, output);
}

async function checkViewport(page, width, label) {
  await page.setViewportSize({ width, height: 1000 });
  await page.goto(`${uiUrl}/admin/learning-progress`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Tiến độ học tập' }).waitFor({ timeout: 12000 });
  const groupRow = page.locator('.monitoring-group-table tbody tr').filter({ hasText: 'Nhóm 45' });
  try {
    await groupRow.waitFor({ timeout: 12000 });
  } catch (error) {
    console.error(JSON.stringify({ viewport: label, url: page.url(), body: (await page.locator('body').innerText()).slice(0, 1600), failedApiResponses }, null, 2));
    await page.screenshot({ path: path.join(evidenceDir, `groups-${label}-failure.png`), fullPage: true });
    throw error;
  }
  assert.equal(await groupRow.count(), 1, `${label}: Nhóm 45 must appear once`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, `${label}: horizontal overflow`);
  await page.screenshot({ path: path.join(evidenceDir, `groups-${label}.png`), fullPage: true });
}

async function run() {
  await fs.mkdir(evidenceDir, { recursive: true });
  isolatedRoot = await fs.mkdtemp('/tmp/release-features-');
  process.chdir(isolatedRoot);
  mongoServer = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1', dbName: `release_features_${unique}` } });
  process.env.MONGODB_URI = mongoServer.getUri(`release_features_${unique}`);
  process.env.JWT_SECRET = `release-features-${unique}`;
  process.env.JWT_REFRESH_SECRET = `release-features-refresh-${unique}`;
  process.env.NODE_ENV = 'test';
  process.env.FRONTEND_URL = 'http://127.0.0.1';
  const [{ default: connectDB }, { default: app }] = await Promise.all([
    import(pathToFileURL(path.join(backendRoot, 'src/configs/database.js'))),
    import(pathToFileURL(path.join(backendRoot, 'src/app.js'))),
  ]);
  await connectDB();
  const fixtures = await seedFixtures();
  backendServer = await new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
  apiUrl = `http://127.0.0.1:${backendServer.address().port}`;
  await waitForHttp(`${apiUrl}/health`, null, { value: '' });
  await startVite(await freePort());
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error' && !/status of 401 \(Unauthorized\)/i.test(message.text())) consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('response', (response) => { if (response.url().includes('/api/v1/') && response.status() >= 400 && !(response.url().includes('/auth/refresh') && response.status() === 401)) failedApiResponses.push({ url: response.url(), status: response.status() }); });
  await page.goto(`${uiUrl}/login`, { waitUntil: 'domcontentloaded' });
  await page.locator('#login-identifier').fill(fixtures.admin.username);
  await page.locator('#login-password').fill('ReleaseAudit!2026');
  await page.getByRole('button', { name: 'Đăng nhập →' }).click();
  await page.waitForURL((url) => url.pathname === '/admin', { timeout: 12000 });

  for (const [width, label] of viewportMatrix) await checkViewport(page, width, label);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel('Tìm trong danh sách nhóm').fill('Nhóm 45');
  await page.locator('.monitoring-group-table tbody tr').filter({ hasText: 'Nhóm 45' }).getByRole('button', { name: 'Xem học viên' }).click();
  const members = page.locator('.monitoring-group-members');
  await members.getByText(/14 học viên/).waitFor({ timeout: 12000 });
  await members.getByText('Trang 1/2').waitFor({ timeout: 12000 });
  await members.getByRole('button', { name: '›' }).click();
  await members.getByText('Trang 2/2').waitFor({ timeout: 12000 });
  await page.screenshot({ path: path.join(evidenceDir, 'groups-expanded-pagination.png'), fullPage: true });

  await page.goto(`${uiUrl}/admin/learning-progress/students/${fixtures.target._id}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: /Chi tiết học tập:/ }).waitFor({ timeout: 12000 });
  await page.getByRole('tab', { name: /Bài tập đã làm/ }).click();
  await page.getByText('Tổng lượt nộp', { exact: true }).waitFor({ timeout: 12000 });
  await page.getByText('Release Part 1 Subexercise', { exact: true }).first().waitFor({ timeout: 12000 });
  await page.getByText('Lần 2', { exact: true }).waitFor({ timeout: 12000 });
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.screenshot({ path: path.join(evidenceDir, 'exercise-history-authenticated-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: /Xem chi tiết/ }).first().click();
  const drawer = page.getByRole('dialog');
  await drawer.waitFor({ timeout: 12000 });
  await drawer.getByRole('heading', { name: 'Release Part 1 Subexercise' }).waitFor({ timeout: 12000 });
  await drawer.getByRole('button', { name: 'Đóng chi tiết' }).click();
  await page.getByRole('button', { name: /Xem chi tiết/ }).last().click();
  await drawer.waitFor({ timeout: 12000 });
  await drawer.getByText('Second question', { exact: true }).waitFor({ timeout: 12000 });
  await drawer.getByText('wrong', { exact: true }).waitFor({ timeout: 12000 });
  await drawer.getByRole('button', { name: 'Sai', exact: true }).click();
  await drawer.getByText('wrong', { exact: true }).waitFor({ timeout: 12000 });
  await page.screenshot({ path: path.join(evidenceDir, 'exercise-history-authenticated-drawer.png'), fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'Exercise history horizontal overflow');
  assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join('\n')}`);
  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join('\n')}`);
  assert.deepEqual(failedApiResponses, [], `unexpected API failures: ${JSON.stringify(failedApiResponses)}`);
  console.log(JSON.stringify({ status: 'PASS', viewports: viewportMatrix.map(([, label]) => label), group45Rows: 1, group45Members: 14, pagination: '2 pages', exerciseAttempts: 2, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length, failedApiResponses: failedApiResponses.length }, null, 2));
  await context.close();
}

let exitCode = 0;
try {
  await run();
} catch (error) {
  exitCode = 1;
  console.error(error.stack || error.message);
} finally {
  try { await browser?.close(); } catch {}
  try { await new Promise((resolve) => viteProcess?.kill('SIGTERM') ? setTimeout(resolve, 300) : resolve()); } catch {}
  try { await new Promise((resolve) => backendServer?.close(resolve)); } catch {}
  try { await mongoose.disconnect(); } catch {}
  try { await mongoServer?.stop(); } catch {}
  try { process.chdir(originalCwd); } catch {}
  try { await fs.rm(isolatedRoot, { recursive: true, force: true }); } catch {}
}
process.exitCode = exitCode;
