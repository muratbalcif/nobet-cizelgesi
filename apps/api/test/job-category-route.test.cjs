require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Module } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { JobCategoryController } = require('../dist/modules/workforce/presentation/job-category.controller');
const { JobCategoryService } = require('../dist/modules/workforce/application/job-category.service');
const { configureApi } = require('../dist/shared/http/configure-api');

test('job category list GET passes global DTO validation; invalid creation reports safe field rules', async () => {
  const categories = [{ id: 'category-1', code: 'ASSISTANT', displayName: 'Yardımcı personel', active: true }];
  const service = {
    list: async () => categories,
    create: async (_workspaceId, _actorId, code, displayName) => ({ id: 'new-category', code, displayName, active: true }),
  };
  class RouteTestModule {}
  Module({
    controllers: [JobCategoryController],
    providers: [{ provide: JobCategoryService, useValue: service }],
  })(RouteTestModule);

  const testingModule = await Test.createTestingModule({ imports: [RouteTestModule] }).compile();
  const app = testingModule.createNestApplication();
  app.setGlobalPrefix('v1');
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  try {
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}/v1/workspaces/20050c8b-08a1-4500-a975-e26c3a772352/job-categories`;
    const listed = await fetch(base);
    assert.equal(listed.status, 200);
    assert.deepEqual(await listed.json(), categories);

    const invalid = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'bad code', displayName: 'x', unexpected: 'must not echo' }),
    });
    assert.equal(invalid.status, 400);
    const problem = await invalid.json();
    assert.equal(problem.code, 'VALIDATION_FAILED');
    assert.ok(problem.errors.some((error) => error.field === 'code'));
    assert.ok(problem.errors.some((error) => error.field === 'unexpected'));
    assert.equal(JSON.stringify(problem).includes('must not echo'), false);
  } finally {
    await app.close();
  }
});
