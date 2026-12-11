import { expect, test, type Page } from '@playwright/test';
import { initialState, installMock, seedConcludedLot, seedSpirit, type MockState } from './mock-supabase';

let s: MockState;

test.beforeEach(async ({ page }) => {
  s = initialState();
  await installMock(page, s);
});

async function login(page: Page, email = 'lider@teste.local', password = 'Senha123') {
  await page.goto('./');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

async function shot(page: Page, name: string) {
  if (process.env.CAPTURAS) await page.screenshot({ path: `docs/capturas/${name}.png`, fullPage: false });
}

test('01 login válido abre a tela inicial com nome e indicadores', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('img', { name: /Sabor Purezza/ })).toBeVisible();
  await shot(page, `login-${test.info().project.name}`);
  await login(page);
  await expect(page.getByRole('heading', { name: 'Olá, Líder' })).toBeVisible();
  await expect(page.getByText('Lotes iniciados hoje')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Iniciar novo lote' })).toBeVisible();
  await shot(page, `inicio-${test.info().project.name}`);
});

test('02 login inválido mostra mensagem em português', async ({ page }) => {
  await login(page, 'lider@teste.local', 'errada');
  await expect(page.getByText('E-mail ou senha incorretos.')).toBeVisible();
});

test('04 usuário inativo não acessa', async ({ page }) => {
  await login(page, 'inativo@teste.local');
  await expect(page.getByText(/está inativo na Rastreabilidade/)).toBeVisible();
});

test('05 usuário do ERP sem perfil de rastreabilidade é bloqueado', async ({ page }) => {
  await login(page, 'erp@teste.local');
  await expect(page.getByText(/não tem acesso à Rastreabilidade/)).toBeVisible();
});

test('05b líder não vê menus administrativos', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('heading', { name: 'Olá, Líder' })).toBeVisible();
  const nav = page.getByRole('complementary', { name: 'Menu principal' });
  await expect(nav.getByRole('link', { name: 'Usuários' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Configurações' })).toHaveCount(0);
  await page.goto('./#/configuracoes');
  await expect(page.getByText('Somente o Administrador pode acessar esta área.')).toBeVisible();
});

test('fluxo completo: duplo clique, receita, dois fabricantes, aguardente, soma, salvamento, retomada e finalização', async ({ page }) => {
  const ag = seedSpirit(s);
  seedSpirit(s, { release_status: 'PENDENTE', released_at: null, released_by_name: null });
  await login(page);
  await page.getByRole('link', { name: 'Iniciar novo lote' }).click();
  // 12 — duplo clique não duplica
  const start = page.getByRole('button', { name: 'Iniciar novo lote' });
  await start.dblclick();
  await expect(page.getByText('Qual receita será produzida?')).toBeVisible();
  expect(s.lots).toHaveLength(1);
  // 10 — primeiro lote segue a configuração
  await expect(page.locator('.lot-big')).toHaveText('000125');

  // 13 — carregamento automático da receita
  await page.getByRole('button', { name: /Massa de teste/ }).click();
  await page.getByRole('button', { name: /Confirmar receita/ }).click();
  for (const n of ['Farinha de trigo (teste)', 'Aguardente (teste)', 'Sal (teste)']) {
    await expect(page.getByRole('region', { name: n })).toBeVisible();
  }
  await expect(page.getByText('0 de 3')).toBeVisible();

  const farinha = page.getByRole('region', { name: 'Farinha de trigo (teste)' });
  const fill = async (scope: ReturnType<Page['getByRole']>, idx: number, v: { mfr?: string; lot?: string; exp?: string; qty: string }) => {
    const rec = scope.locator('.record').nth(idx);
    if (v.mfr !== undefined) await rec.getByLabel(/^Fabricante( \*)?$/).fill(v.mfr);
    if (v.lot !== undefined) await rec.getByLabel('Lote do fabricante').fill(v.lot);
    if (v.exp !== undefined) await rec.getByLabel('Validade').fill(v.exp);
    await rec.getByLabel('Quantidade usada').fill(v.qty);
  };
  const future = new Date(Date.now() + 120 * 86400000);
  const exp = `${String(future.getDate()).padStart(2, '0')}/${String(future.getMonth() + 1).padStart(2, '0')}/${future.getFullYear()}`;

  // 14 e 15 — dois fabricantes no mesmo ingrediente
  await fill(farinha, 0, { mfr: 'Fabricante A', lot: 'FT001', exp, qty: '75' });
  await farinha.getByRole('button', { name: 'Adicionar outro lote deste ingrediente' }).click();
  await fill(farinha, 1, { mfr: 'Fabricante B', lot: '00FT002', exp, qty: '25,5' });
  // 22 — salvamento só confirma após o servidor
  await expect(page.locator('.action-bar').getByText('Salvo')).toBeVisible({ timeout: 10000 });
  expect(s.records.map((r) => r.manufacturer_lot).sort()).toEqual(['00FT002', 'FT001']);
  // 17 — soma correta
  await expect(farinha.getByText('Total registrado: 100,5 kg')).toBeVisible();
  await expect(farinha.getByText(/diferente da quantidade de referência/)).toBeVisible();

  // 20 — vencido é bloqueado já na tela
  const sal = page.getByRole('region', { name: 'Sal (teste)' });
  await fill(sal, 0, { mfr: 'Salineira', lot: 'S1', exp: '01/01/2020', qty: '2' });
  await expect(sal.getByText('Matéria-prima vencida. Não é permitido usar.')).toBeVisible();
  await sal.locator('.record').first().getByLabel('Validade').fill(exp);

  // 25 — finalização incompleta bloqueada (aguardente pendente)
  await expect(page.locator('.action-bar').getByText('Salvo')).toBeVisible({ timeout: 10000 });
  await page.getByRole('button', { name: 'Finalizar lote' }).click();
  await expect(page.getByText(/Faltam 1 ingrediente/)).toBeVisible();

  // 23 — retomada após fechar a tela
  await page.reload();
  await expect(page.locator('.lot-big')).toHaveText('000125');
  await expect(page.getByRole('region', { name: 'Farinha de trigo (teste)' }).getByText('Total registrado: 100,5 kg')).toBeVisible();

  // Aguardente: só aparecem recebimentos LIBERADOS; o líder escolhe o lote interno e informa a quantidade
  const agua = page.getByRole('region', { name: 'Aguardente (teste)' });
  await expect(agua.getByRole('listbox').getByRole('option')).toHaveCount(1);
  await expect(agua.getByText('AG-000002')).toHaveCount(0);
  await agua.getByRole('option', { name: /AG-000001/ }).click();
  await expect(agua.getByText('Distribuidora Teste')).toBeVisible();
  await expect(agua.getByText('Não informado').first()).toBeVisible();
  await agua.locator('.record').first().getByLabel('Quantidade usada').fill('4');
  await expect(page.locator('.action-bar').getByText('Salvo')).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('3 de 3')).toBeVisible();
  expect(s.records.find((r) => r.spirit_receipt_id === ag.id)?.internal_lot_snapshot).toBe('AG-000001');
  await shot(page, `lote-preenchido-${test.info().project.name}`);

  // 26 — finalização correta
  await page.getByRole('button', { name: 'Finalizar lote' }).click();
  await expect(page.getByRole('dialog', { name: 'Conferir e finalizar lote' })).toBeVisible();
  await page.getByLabel('Quantidade produzida').fill('1500');
  await page.getByLabel('Unidade').last().selectOption('un');
  await shot(page, `finalizar-${test.info().project.name}`);
  await page.getByRole('button', { name: 'Confirmar e finalizar' }).click();
  await expect(page.getByText('Concluído').first()).toBeVisible();
  expect(s.lots[0].status).toBe('CONCLUIDO');
  // 28 — lote concluído abre somente leitura
  await expect(page.getByRole('button', { name: 'Finalizar lote' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Baixar PDF' })).toBeVisible();
  await shot(page, `lote-concluido-${test.info().project.name}`);

  // 34 — PDF baixado com o nome padrão
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar PDF' }).click()]);
  expect(dl.suggestedFilename()).toBe('RASTREABILIDADE_LOTE_000125.pdf');

  // 32/33 — rastreabilidade pela matéria-prima
  await page.goto('./#/rastreabilidade');
  await page.getByRole('tab', { name: /matéria-prima/ }).click();
  await page.getByLabel(/^Fabricante( \*)?$/).fill('fabricante b');
  await page.getByLabel('Lote do fabricante').fill('00FT002');
  await page.getByRole('button', { name: 'Pesquisar lotes afetados' }).click();
  await expect(page.getByText('1 lote(s) produzido(s)')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Lote 000125' })).toBeVisible();
  await shot(page, `rastreabilidade-${test.info().project.name}`);

  // V1.1 — rastreabilidade pelo lote interno da aguardente e pela nota fiscal, sem acento
  await page.getByRole('button', { name: 'Limpar' }).click();
  await page.getByLabel('Lote interno da aguardente').fill('ag-000001');
  await page.getByRole('button', { name: 'Pesquisar lotes afetados' }).click();
  await expect(page.getByText('1 lote(s) produzido(s)')).toBeVisible();
  await page.getByRole('button', { name: 'Limpar' }).click();
  await page.getByLabel('Nota fiscal').fill(ag.invoice_number);
  await page.getByRole('button', { name: 'Pesquisar lotes afetados' }).click();
  await expect(page.getByRole('link', { name: 'Lote 000125' })).toBeVisible();
});

test('24 perda de conexão: mantém o formulário, avisa e impede finalizar', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Iniciar novo lote' }).click();
  await page.getByRole('button', { name: 'Iniciar novo lote' }).click();
  await page.getByRole('button', { name: /Massa de teste/ }).click();
  await page.getByRole('button', { name: /Confirmar receita/ }).click();
  const farinha = page.getByRole('region', { name: 'Farinha de trigo (teste)' });
  await expect(farinha).toBeVisible();
  s.offline = true;
  await page.context().setOffline(true);
  const rec = farinha.locator('.record').first();
  await rec.getByLabel(/^Fabricante( \*)?$/).fill('Fabricante A');
  await rec.getByLabel('Lote do fabricante').fill('L1');
  await rec.getByLabel('Validade').fill('01/01/2099');
  await rec.getByLabel('Quantidade usada').fill('10');
  await expect(page.locator('.action-bar').getByText('Sem conexão')).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole('button', { name: 'Finalizar lote' })).toBeDisabled();
  expect(s.records).toHaveLength(0);
  // volta a conexão: envia sozinho
  s.offline = false;
  await page.context().setOffline(false);
  await expect(page.locator('.action-bar').getByText('Salvo')).toBeVisible({ timeout: 15000 });
  expect(s.records).toHaveLength(1);
});

test('09 administrador configura a numeração inicial', async ({ page }) => {
  await login(page, 'admin@teste.local');
  await page.goto('./#/configuracoes');
  await page.locator('#s-prefix').fill('SP-');
  await page.locator('#s-next').fill('300');
  await expect(page.getByTestId('s-preview')).toHaveText('SP-000300');
  await expect(page.getByTestId('ag-preview')).toHaveText('AG-000001');
  await page.getByRole('button', { name: 'Salvar numeração', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Numeração atualizada.')).toBeVisible();
  expect(s.settings.next_lot_number).toBe(300);
  // numeração independente da aguardente
  await page.locator('#ag-next').fill('50');
  await expect(page.getByTestId('ag-preview')).toHaveText('AG-000050');
  await page.getByRole('button', { name: 'Salvar numeração da aguardente' }).click();
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect.poll(() => s.settings.spirit_next_number).toBe(50);
  expect(s.settings.next_lot_number).toBe(300);
  await shot(page, `configuracoes-${test.info().project.name}`);
});


test('V1.1 aguardente: líder registra pendente, admin libera, etiqueta e duplo clique não duplica', async ({ page }) => {
  await login(page);
  await expect(page.getByRole('heading', { name: 'Olá, Líder' })).toBeVisible();
  await page.goto('./#/aguardente');
  await page.getByRole('link', { name: 'Registrar recebimento' }).click();
  await expect(page.getByText(/próximo: AG-000001/)).toBeVisible();
  await page.getByLabel(/^Tonel/).fill('T-10');
  await page.getByLabel(/Quantidade recebida/).fill('180,5');
  await page.getByLabel(/^Nota fiscal/).fill('NF-777');
  await page.getByLabel(/^Fornecedor/).fill('Distribuidora Sul');
  await page.getByLabel(/^Fabricante/).fill('Alambique Serra');
  // sem lote, fabricação e validade: exige justificativa (não inventa datas)
  await page.getByRole('button', { name: 'Registrar recebimento' }).click();
  await expect(page.getByText(/Explique por que lote/)).toBeVisible();
  await page.getByLabel(/Justificativa da ausência/).fill('O tonel não traz lote nem validade.');
  await shot(page, `aguardente-recebimento-${test.info().project.name}`);
  await page.getByRole('button', { name: 'Registrar recebimento' }).dblclick();
  await expect(page.getByRole('heading', { name: 'Aguardente AG-000001' })).toBeVisible();
  expect(s.spirits).toHaveLength(1);
  expect(s.spirits[0].release_status).toBe('PENDENTE');
  await expect(page.getByText(/Aguardando liberação do Administrador/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Liberar para uso' })).toHaveCount(0);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar etiqueta (PDF)' }).click()]);
  expect(dl.suggestedFilename()).toBe('ETIQUETA_AG-000001.pdf');

  // administrador libera
  await page.evaluate(() => localStorage.removeItem('sp-rastreabilidade-auth'));
  await login(page, 'admin@teste.local');
  await page.goto(`./#/aguardente/${s.spirits[0].id}`);
  await page.getByRole('button', { name: 'Liberar para uso' }).click();
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Situação atualizada.')).toBeVisible();
  expect(s.spirits[0].release_status).toBe('LIBERADO');
  await expect(page.getByText('Recebimento liberado')).toBeVisible();
  await shot(page, `aguardente-detalhe-${test.info().project.name}`);
  await page.goto('./#/aguardente');
  await expect(page.getByText('AG-000001')).toBeVisible();
  await shot(page, `aguardente-lista-${test.info().project.name}`);
});

test('V1.1 utilizar dados do último lote: revalida, não registra consumo e exige quantidade', async ({ page }) => {
  const ag = seedSpirit(s);
  seedConcludedLot(s, ag.id);
  const before = s.records.length;
  await login(page);
  await page.getByRole('link', { name: 'Iniciar novo lote' }).click();
  await page.getByRole('button', { name: 'Iniciar novo lote' }).click();
  await page.getByRole('button', { name: /Massa de teste/ }).click();
  await page.getByRole('button', { name: /Confirmar receita/ }).click();
  await page.getByRole('button', { name: 'Utilizar dados do último lote' }).click();
  const dlg = page.getByRole('dialog', { name: 'Utilizar dados do último lote' });
  await expect(dlg.getByText(/vencido/)).toBeVisible(); // sal vencido não pode ser reaproveitado
  await shot(page, `reaproveitar-${test.info().project.name}`);
  await dlg.getByRole('button', { name: /Carregar 2 ingrediente/ }).click();
  const farinha = page.getByRole('region', { name: 'Farinha de trigo (teste)' });
  await expect(farinha.locator('.record')).toHaveCount(2);
  await expect(farinha.locator('.record').first().getByLabel(/^Fabricante( \*)?$/)).toHaveValue('Moinho Anterior');
  await expect(farinha.locator('.record').first().getByLabel('Quantidade usada')).toHaveValue('');
  await expect(farinha.getByText(/Dados trazidos do lote/).first()).toBeVisible();
  const agua = page.getByRole('region', { name: 'Aguardente (teste)' });
  await expect(agua.getByText('AG-000001')).toBeVisible();
  await page.waitForTimeout(2000);
  expect(s.records.length).toBe(before); // nada gravado sem a quantidade
  await farinha.locator('.record').nth(0).getByLabel('Quantidade usada').fill('50');
  await expect(page.locator('.action-bar').getByText('Salvo')).toBeVisible({ timeout: 10000 });
  expect(s.records.length).toBe(before + 1);
});

test('V1.1 rascunho local não é enviado por outro usuário no mesmo aparelho', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Iniciar novo lote' }).click();
  await page.getByRole('button', { name: 'Iniciar novo lote' }).click();
  await page.getByRole('button', { name: /Massa de teste/ }).click();
  await page.getByRole('button', { name: /Confirmar receita/ }).click();
  const lotUrl = page.url();
  const farinha = page.getByRole('region', { name: 'Farinha de trigo (teste)' });
  await expect(farinha).toBeVisible();
  s.offline = true;
  await page.context().setOffline(true);
  const rec = farinha.locator('.record').first();
  await rec.getByLabel(/^Fabricante( \*)?$/).fill('Fabricante do Líder');
  await rec.getByLabel('Lote do fabricante').fill('LID-1');
  await rec.getByLabel('Validade').fill('01/01/2099');
  await rec.getByLabel('Quantidade usada').fill('10');
  await expect(page.locator('.action-bar').getByText('Sem conexão')).toBeVisible({ timeout: 10000 });
  await page.goto('about:blank');
  s.offline = false;
  await page.context().setOffline(false);
  await page.goto('./');
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('sp-rast-rascunho-')));
  expect(keys.some((k) => k.includes('u-lider'))).toBe(true);
  // outra pessoa entra no mesmo aparelho
  await page.evaluate(() => localStorage.removeItem('sp-rastreabilidade-auth'));
  await login(page, 'admin@teste.local');
  await expect(page.getByRole('heading', { name: /Olá, Admin/ })).toBeVisible();
  await page.goto(lotUrl);
  await expect(page.getByRole('region', { name: 'Farinha de trigo (teste)' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Farinha de trigo (teste)' }).getByLabel(/^Fabricante( \*)?$/).first()).toHaveValue('');
  await page.waitForTimeout(2500);
  expect(s.records).toHaveLength(0);
});

test('V1.1 remover registro durante o salvamento automático não o recria', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Iniciar novo lote' }).click();
  await page.getByRole('button', { name: 'Iniciar novo lote' }).click();
  await page.getByRole('button', { name: /Massa de teste/ }).click();
  await page.getByRole('button', { name: /Confirmar receita/ }).click();
  const sal = page.getByRole('region', { name: 'Sal (teste)' });
  const rec = sal.locator('.record').first();
  await rec.getByLabel(/^Fabricante( \*)?$/).fill('Salineira');
  await rec.getByLabel('Lote do fabricante').fill('S1');
  await rec.getByLabel('Validade').fill('01/01/2099');
  await rec.getByLabel('Quantidade usada').fill('2');
  await sal.getByRole('button', { name: 'Remover registro 1' }).click();
  await page.getByRole('dialog', { name: 'Remover registro?' }).getByRole('button', { name: 'Remover' }).click();
  await page.waitForTimeout(3000);
  expect(s.records).toHaveLength(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Sal (teste)' })).toBeVisible();
  // o registro removido não volta: no máximo um registro novo, vazio
  for (const v of await page.getByRole('region', { name: 'Sal (teste)' }).getByLabel(/^Fabricante( \*)?$/).all()) await expect(v).toHaveValue('');
  expect(s.records).toHaveLength(0);
});

test('V1.1 exclusão segura de ingrediente: bloqueia o usado e exclui o nunca usado', async ({ page }) => {
  await login(page, 'admin@teste.local');
  await page.goto('./#/ingredientes');
  await page.getByRole('button', { name: 'Excluir Sal (teste)' }).click();
  await expect(page.getByText(/Não é possível excluir/)).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Inativar' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Voltar' }).click();
  await page.getByRole('button', { name: 'Excluir Fermento (teste, nunca usado)' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
  await expect.poll(() => s.ingredients.some((i) => i.name.startsWith('Fermento'))).toBe(false);
  expect(s.ingredients.some((i) => i.name === 'Sal (teste)')).toBe(true);
});
