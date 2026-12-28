// Sobe a stack inteira para o E2E: infra (Docker Compose), os 5 serviços e o gateway (jars), os dados de teste,
// e o shell com os 5 microfrontends (build + preview). Serve igual para a máquina local e para o CI.
//
// Os 8 repositórios ficam lado a lado (MINI_ROOT, por padrão a pasta acima do shell). Variáveis úteis:
//   MINI_ROOT   pasta que contém os repositórios
//   JAVA_HOME_21 JDK 21 para os jars (senão usa o `java` do PATH)
//   GATEWAY_PORT porta do gateway (padrão 8080); útil quando a 8080 já está ocupada
//   DEMONSTRACAO=true enche a vitrine com os produtos do canvas (demonstracao.sql); o E2E não precisa deles
//   OBSERVABILIDADE=true sobe também Grafana, Prometheus, Tempo e Loki (perfil do Compose) e liga o agente do
//                OpenTelemetry nos jars, para ver os traces da compra em http://localhost:3000
//   SANDBOX=true lê mini-ecommerce-backend/.env (fora do git) e usa o que estiver lá: Mercado Pago e Melhor Envio de
//                teste no lugar dos adapters fake. O E2E roda sem isso, porque ele paga pelo webhook do fake.
// Os logs ficam em e2e/.stack/*.log e os pids em e2e/.stack/pids.json (o parar.mjs usa).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const shell = resolve(aqui, '..', '..');
const raiz = resolve(process.env.MINI_ROOT ?? join(shell, '..'));
const repo = (nome) => join(raiz, `mini-ecommerce-${nome}`);
const pasta = join(aqui, '..', '.stack');
mkdirSync(pasta, { recursive: true });

const windows = process.platform === 'win32';
const GATEWAY_PORT = Number(process.env.GATEWAY_PORT ?? 8080);
const API = `http://localhost:${GATEWAY_PORT}/api`;
const demonstracao = process.env.DEMONSTRACAO === 'true';
const observabilidade = process.env.OBSERVABILIDADE === 'true';
const pids = {};

if (process.env.SANDBOX === 'true') {
  const arquivo = join(repo('backend'), '.env');
  if (!existsSync(arquivo)) throw new Error(`SANDBOX=true precisa do arquivo ${arquivo}; copie o .env.example de lá`);
  process.loadEnvFile(arquivo); // o que já está definido no terminal tem prioridade
}
// O botão "Simular pagamento" fala com o webhook do gateway fake: com o Mercado Pago ele não existe.
const pagamentoFake = (process.env.PAGAMENTO_GATEWAY ?? 'fake') === 'fake';

function java() {
  const home = process.env.JAVA_HOME_21;
  return home ? join(home, 'bin', windows ? 'java.exe' : 'java') : 'java';
}

/** No Windows, .bat e os shims do corepack/pnpm só rodam por um shell (o comando pode vir entre aspas). */
const precisaDeShell = (comando) => /gradlew.bat"?$|^(pnpm|corepack)$/.test(comando);

/** Roda um comando até o fim; qualquer falha derruba o script com a saída. */
function rodar(comando, args, opcoes = {}) {
  console.log(`$ ${comando} ${args.join(' ')}`);
  const r = spawnSync(comando, args, { stdio: 'inherit', shell: windows && precisaDeShell(comando), ...opcoes });
  if (r.status !== 0) throw new Error(`falhou (status ${r.status}, sinal ${r.signal}, erro ${r.error?.message}): ${comando} ${args.join(" ")}`);
}

/** Processo de longa duração: saída em arquivo de log, pid guardado para o parar.mjs. */
function emSegundoPlano(nome, comando, args, opcoes = {}) {
  if (pids[nome]) throw new Error(`já existe um processo chamado "${nome}": o pid dele se perderia e o parar.mjs não o encerraria`);
  const log = openSync(join(pasta, `${nome}.log`), 'w');
  const filho = spawn(comando, args, { stdio: ['ignore', log, log], detached: true, shell: windows && comando === 'corepack', windowsHide: true, ...opcoes });
  filho.unref();
  pids[nome] = filho.pid;
  writeFileSync(join(pasta, 'pids.json'), JSON.stringify(pids, null, 2));
  console.log(`> ${nome} (pid ${filho.pid})`);
}

// O agente do OpenTelemetry instrumenta as classes na subida: seis JVMs com ele passam fácil de 3 minutos.
async function esperar(nome, url, ms = observabilidade ? 420_000 : 180_000, aceita = (r) => r.ok) {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    try {
      if (aceita(await fetch(url))) return console.log(`✓ ${nome} no ar`);
    } catch {
      // ainda subindo
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${nome} não respondeu em ${ms / 1000}s (${url}); veja e2e/.stack/${nome}.log`);
}

// O jar mais recente da pasta (sem o -plain): uma pasta build/ antiga pode ter jars de versões passadas.
const jar = (dir) => {
  const libs = join(dir, 'build', 'libs');
  const jars = readdirSync(libs).filter((f) => f.endsWith('.jar') && !f.endsWith('-plain.jar'));
  jars.sort((x, y) => statSync(join(libs, y)).mtimeMs - statSync(join(libs, x)).mtimeMs);
  return join(libs, jars[0]);
};

// 1) infra
const backend = repo('backend');
const gradlew = windows ? `"${join(backend, 'gradlew.bat')}"` : './gradlew';
const perfil = observabilidade ? ['--profile', 'observabilidade'] : [];
rodar('docker', ['compose', '-f', join(backend, 'infra', 'docker-compose.yml'), ...perfil, 'up', '-d', '--wait']);

// 2) jars e serviços
const apps = [
  ['catalogo', join(backend, 'catalogo-service', 'bootstrap'), 8081],
  ['carrinho', join(backend, 'carrinho-service', 'bootstrap'), 8082],
  ['pedido', join(backend, 'pedido-service', 'bootstrap'), 8083],
  ['pagamento', join(backend, 'pagamento-service', 'bootstrap'), 8084],
  ['estoque', join(backend, 'estoque-service', 'bootstrap'), 8085],
  ['gateway', join(backend, 'gateway'), GATEWAY_PORT],
];
// Com observabilidade, `copiarAgenteOtel` deixa o agente em build/otel de cada app (o mesmo do bootRun e do Dockerfile).
const tarefas = observabilidade ? ['bootJar', 'copiarAgenteOtel'] : ['bootJar'];
const projeto = (n) => (n === 'gateway' ? ':gateway' : `:${n}-service:bootstrap`);
rodar(gradlew, ['--console=plain', '-x', 'test', ...apps.flatMap(([n]) => tarefas.map((t) => `${projeto(n)}:${t}`))], { cwd: backend });
for (const [nome, dir] of apps) {
  // SERVER_PORT sobrepõe `server.port` do application.yml (só o gateway precisa disso).
  const env = nome === 'gateway' ? { ...process.env, SERVER_PORT: String(GATEWAY_PORT) } : process.env;
  const agente = observabilidade
    ? [`-javaagent:${join(dir, 'build', 'otel', 'opentelemetry-javaagent.jar')}`, '-Dotel.metrics.exporter=none', `-Dotel.service.name=${nome === 'gateway' ? nome : `${nome}-service`}`]
    : [];
  emSegundoPlano(nome, java(), [...agente, '-jar', jar(dir)], { cwd: backend, env });
}
for (const [nome, , porta] of apps) await esperar(nome, `http://localhost:${porta}/actuator/health`);

// 3) dados de teste: um produto na vitrine (ainda não há endpoint para criar categoria) e o carrinho de teste vazio.
// O saldo não entra por SQL: o preparo do E2E (estoque.setup.ts) ajusta pela tela do admin, porque só o
// estoque-service, pela regra dele, publica o evento que o catálogo escuta.
const mysql = (schema, arquivoSql) =>
  rodar('docker', ['compose', '-f', join(backend, 'infra', 'docker-compose.yml'), 'exec', '-T', 'mysql', 'sh', '-c', `mysql -uroot -p"$MYSQL_ROOT_PASSWORD" ${schema}`], {
    input: readFileSync(join(aqui, arquivoSql)),
    stdio: ['pipe', 'inherit', 'inherit'],
    shell: false,
  });
mysql('catalogo', 'seed.sql');
mysql('carrinho', 'limpar-carrinho.sql');
if (demonstracao) mysql('catalogo', 'demonstracao.sql');

// 4) microfrontends e shell: build e preview (as portas são as do manifesto padrão do shell)
const front = [
  ['catalogo', 5174],
  ['carrinho', 5175],
  ['checkout', 5176],
  ['conta', 5177],
  ['admin', 5178],
  ['shell', 5173],
];
// Catálogo e carrinho apontam para a rota do próprio serviço; os outros falam com mais de um serviço, então usam a
// base /api e escolhem o prefixo em cada chamada.
const apiDoMfe = { catalogo: `${API}/catalogo`, carrinho: `${API}/carrinho`, checkout: API, conta: API, admin: API, shell: API };
const pnpm = (dir, nome, ...args) =>
  rodar('corepack', ['pnpm@10', ...args], { cwd: dir, env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', VITE_API_URL: apiDoMfe[nome], VITE_SIMULAR_PIX: String(pagamentoFake) } });
for (const [nome] of front) pnpm(nome === 'shell' ? shell : repo(`mfe-${nome}`), nome, 'build');
for (const [nome, porta] of front) {
  const dir = nome === 'shell' ? shell : repo(`mfe-${nome}`);
  // "mfe-catalogo", e não "catalogo": o serviço de mesmo nome já tem um pid e um log com esse nome.
  const processo = nome === 'shell' ? 'shell' : `mfe-${nome}`;
  emSegundoPlano(processo, 'corepack', ['pnpm@10', 'preview'], { cwd: dir, env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' } });
  await esperar(processo, `http://localhost:${porta}/`, 60_000);
}
await esperar('keycloak', 'http://localhost:8180/realms/mini/.well-known/openid-configuration', 60_000);
console.log('\nStack pronta. Rode: pnpm e2e   (e, ao terminar, pnpm e2e:parar)');
