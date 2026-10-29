import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorState } from './error-state';
import { EmptyState } from './empty-state';
import { LoadingState } from './loading-state';

test('LoadingState announces progress to assistive technology', () => {
  const markup = renderToStaticMarkup(createElement(LoadingState, { label: 'Çalışma alanları yükleniyor' }));

  assert.match(markup, /role="status"/);
  assert.match(markup, /Çalışma alanları yükleniyor/);
});

test('ErrorState shows a safe message and correlation reference', () => {
  const markup = renderToStaticMarkup(createElement(ErrorState, {
    message: 'İstek tamamlanamadı.',
    correlationId: 'correlation-123',
  }));

  assert.match(markup, /role="alert"/);
  assert.match(markup, /İstek tamamlanamadı\./);
  assert.match(markup, /correlation-123/);
});

test('EmptyState makes the empty result and next action clear', () => {
  const markup = renderToStaticMarkup(createElement(EmptyState, {
    title: 'Henüz çalışma alanı yok',
    description: 'İlk biriminizi oluşturarak başlayın.',
  }));

  assert.match(markup, /Henüz çalışma alanı yok/);
  assert.match(markup, /İlk biriminizi oluşturarak başlayın\./);
});
