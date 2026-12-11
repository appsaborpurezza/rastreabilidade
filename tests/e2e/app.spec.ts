import { expect, test, type Page } from '@playwright/test';
import { initialState, installMock, type MockState } from './mock-supabase';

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

test('fluxo completo: duplo clique, receita, dois fabricantes, soma, salvamento, retomada e finalização', async ({ page }) => {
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
  for (const n of ['Farinha de trigo (teste)', 'Água (teste)', 'Sal (teste)']) {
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

  // 25 — finalização incompleta bloqueada (água pendente)
  await expect(page.locator('.action-bar').getByText('Salvo')).toBeVisible({ timeout: 10000 });
  await page.getByRole('button', { name: 'Finalizar lote' }).click();
  await expect(page.getByText(/Faltam 1 ingrediente/)).toBeVisible();

  // 23 — retomada após fechar a tela
  await page.reload();
  await expect(page.locator('.lot-big')).toHaveText('000125');
  await expect(page.getByRole('region', { name: 'Farinha de trigo (teste)' }).getByText('Total registrado: 100,5 kg')).toBeVisible();

  // Água: campos dispensados aparecem como Não aplicável
  const agua = page.getByRole('region', { name: 'Água (teste)' });
  await expect(agua.getByText('Não aplicável').first()).toBeVisible();
  await agua.locator('.record').first().getByLabel('Quantidade usada').fill('40');
  await expect(page.locator('.action-bar').getByText('Salvo')).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('3 de 3')).toBeVisible();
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
  await page.getByLabel('Prefixo (opcional)').fill('SP-');
  await page.getByLabel('Próximo número').fill('300');
  await expect(page.getByTestId('next-preview')).toHaveText('SP-000300');
  await page.getByRole('button', { name: 'Salvar numeração' }).click();
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Numeração atualizada.')).toBeVisible();
  expect(s.settings.next_lot_number).toBe(300);
  await shot(page, `configuracoes-${test.info().project.name}`);
});
