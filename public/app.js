/* Utilitários compartilhados pelas telas */
(function () {
  'use strict';

  /* ------------------------------ formatação ------------------------------ */
  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // O servidor devolve datas como texto "AAAA-MM-DD" e "AAAA-MM-DD HH:MM:SS"
  function data(v) {
    if (!v) return '';
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v);
  }
  function hora(v) {
    if (!v) return '';
    const m = String(v).match(/(\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : '';
  }
  function dataHora(v) {
    if (!v) return '';
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : data(v);
  }
  function dataEHora(d, h) {
    if (!d) return '';
    return h ? `${data(d)} ${hora(h)}` : data(d);
  }
  function cpf(v) {
    const d = String(v || '').replace(/\D/g, '');
    return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : (v || '');
  }
  function numero(v) {
    if (v === null || v === undefined || v === '') return '';
    const n = Number(v);
    return Number.isNaN(n) ? String(v) : n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  }
  function telefone(ddd, fone) {
    if (!fone) return '';
    return ddd ? `(${ddd}) ${fone}` : fone;
  }

  /* ------------------------------ requisições ----------------------------- */
  async function api(url) {
    let resp;
    try {
      resp = await fetch(url, { headers: { Accept: 'application/json' } });
    } catch (e) {
      throw new Error('Não foi possível conectar ao servidor. Verifique se o sistema está aberto.');
    }
    let corpo = null;
    try {
      corpo = await resp.json();
    } catch (e) {
      /* resposta sem JSON */
    }
    if (!resp.ok) throw new Error((corpo && corpo.error) || `Erro ${resp.status} ao consultar.`);
    return { dados: corpo, limitado: resp.headers.get('X-Resultado-Limitado') === '1' };
  }

  // Baixa um arquivo (PDF/CSV) mostrando erro amigável se falhar
  async function baixar(url, nomePadrao, botao) {
    const textoOriginal = botao ? botao.innerHTML : '';
    if (botao) {
      botao.disabled = true;
      botao.textContent = 'Gerando...';
    }
    try {
      const resp = await fetch(url);
      if (!resp.ok) {
        let msg = 'Falha ao gerar o arquivo.';
        try { msg = (await resp.json()).error || msg; } catch (e) { /* ignore */ }
        throw new Error(msg);
      }
      const disp = resp.headers.get('Content-Disposition') || '';
      const m = disp.match(/filename="?([^";]+)"?/);
      const blob = await resp.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = m ? m[1] : nomePadrao;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    } catch (e) {
      toast(e.message, true);
    } finally {
      if (botao) {
        botao.disabled = false;
        botao.innerHTML = textoOriginal;
      }
    }
  }

  /* ------------------- HTML seguro para evoluções/anamneses ---------------- */
  const TAGS_PERMITIDAS = new Set([
    'P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'SPAN',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'BLOCKQUOTE', 'SUB', 'SUP',
  ]);
  const TAGS_DESCARTAR = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'IMG', 'svg', 'SVG', 'LINK', 'META']);

  function limparNo(origem, destino) {
    origem.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        destino.appendChild(document.createTextNode(n.textContent));
      } else if (n.nodeType === Node.ELEMENT_NODE) {
        if (TAGS_DESCARTAR.has(n.tagName)) return;
        if (TAGS_PERMITIDAS.has(n.tagName)) {
          const el = document.createElement(/^H[1-6]$/.test(n.tagName) ? 'h4' : n.tagName.toLowerCase());
          limparNo(n, el); // sem atributos (remove estilos, eventos, links)
          destino.appendChild(el);
        } else {
          limparNo(n, destino);
        }
      }
    });
  }

  function decodificarEntidades(s) {
    const t = document.createElement('textarea');
    t.innerHTML = s;
    return t.value;
  }

  /** Devolve { html, ehTexto } com conteúdo seguro para innerHTML */
  function conteudoSeguro(conteudo) {
    let s = String(conteudo || '');
    if (!/<[a-zA-Z/]/.test(s) && /&lt;/i.test(s)) s = decodificarEntidades(s); // HTML gravado "escapado"
    if (!/<\/?[a-zA-Z][^>]*>/.test(s)) {
      const texto = decodificarEntidades(s)
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n') // no máximo uma linha em branco seguida
        .trim();
      return { html: esc(texto), ehTexto: true };
    }
    const doc = new DOMParser().parseFromString(s, 'text/html');
    const div = document.createElement('div');
    limparNo(doc.body, div);
    // Remove parágrafos vazios e excesso de quebras de linha seguidas
    div.querySelectorAll('p, div, span').forEach((el) => {
      if (!el.textContent.trim() && !el.querySelector('br, li, td')) el.remove();
    });
    const html = div.innerHTML
      .replace(/(<br>\s*){3,}/g, '<br><br>')
      .replace(/^(\s*<br>)+|(<br>\s*)+$/g, '');
    return { html, ehTexto: false };
  }

  /* ---------------------------------- UI ---------------------------------- */
  let toastTimer;
  function toast(msg, erro) {
    let el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.toggle('erro', Boolean(erro));
    el.classList.add('visivel');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('visivel'), 4500);
  }

  function topo(ativo) {
    const el = document.getElementById('topbar');
    if (!el) return;
    const itens = [
      ['pacientes', 'paciente.html', 'Pacientes'],
      ['atendimentos', 'atendimento.html', 'Atendimentos'],
      ['relatorio', 'relatorio.html', 'Relatório'],
    ];
    el.className = 'topbar';
    el.innerHTML = `
      <a class="marca" href="index.html" title="Início">
        <img src="logo.png" alt="Hospital Nossa Senhora de Fátima">
        <span>Consulta de prontuários</span>
      </a>
      <nav>${itens.map(([id, href, nome]) => `<a href="${href}" class="${id === ativo ? 'ativo' : ''}">${nome}</a>`).join('')}</nav>
      <button class="sair" type="button" title="Encerrar o sistema">Sair</button>`;
    el.querySelector('.sair').addEventListener('click', sair);
  }

  async function sair() {
    if (!confirm('Encerrar o sistema de consulta?')) return;
    try {
      await fetch('/sair', { method: 'POST' });
    } catch (e) { /* servidor já encerrado */ }
    document.body.innerHTML = '<div class="vazio"><strong>Sistema encerrado.</strong>Você já pode fechar esta janela.</div>';
    window.close();
  }

  function campo(rotulo, valor, opts = {}) {
    const vazio = valor === null || valor === undefined || String(valor).trim() === '';
    if (vazio && opts.ocultarVazio) return '';
    return `<div class="campo-ro${opts.largo ? ' largo' : ''}">
      <span class="rot">${esc(rotulo)}</span>
      <span class="val${vazio ? ' nd' : ''}${opts.destaque ? ' destaque' : ''}">${vazio ? 'Não informado' : (opts.html ? valor : esc(valor))}</span>
    </div>`;
  }

  function carregando(el, msg) {
    el.innerHTML = `<div class="carregando">${esc(msg || 'Carregando...')}</div>`;
  }

  function vazio(el, titulo, texto) {
    el.innerHTML = `<div class="vazio"><strong>${esc(titulo)}</strong>${esc(texto || '')}</div>`;
  }

  /* -------------------------------- máscaras ------------------------------ */
  function mascaraData(input) {
    const d = input.value.replace(/\D/g, '').slice(0, 8);
    input.value = d.length > 4 ? `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`
      : d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
  }
  function mascaraCpf(input) {
    const d = input.value.replace(/\D/g, '').slice(0, 11);
    let s = d.slice(0, 3);
    if (d.length > 3) s += '.' + d.slice(3, 6);
    if (d.length > 6) s += '.' + d.slice(6, 9);
    if (d.length > 9) s += '-' + d.slice(9);
    input.value = s;
  }
  function soDigitos(input, max) {
    input.value = input.value.replace(/\D/g, '').slice(0, max || 20);
  }

  /** Aplica a máscara adequada conforme o tipo de busca */
  function configurarMascara(input, obterTipo, mapa) {
    input.addEventListener('input', () => {
      const tipo = obterTipo();
      const conf = mapa[tipo];
      if (conf === 'data') mascaraData(input);
      else if (conf === 'cpf') mascaraCpf(input);
      else if (typeof conf === 'number') soDigitos(input, conf);
    });
  }

  function parametro(nome) {
    return new URLSearchParams(location.search).get(nome);
  }
  function definirParametro(nome, valor) {
    const url = new URL(location.href);
    if (valor === null || valor === undefined || valor === '') url.searchParams.delete(nome);
    else url.searchParams.set(nome, valor);
    history.replaceState(null, '', url);
  }

  // Destaca termos (já escapados) num HTML
  function destacar(html, termo) {
    if (!termo) return html;
    const t = termo.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!t) return html;
    return html.replace(new RegExp(`(?![^<]*>)(${t})`, 'gi'), '<mark>$1</mark>');
  }

  window.App = {
    esc, data, hora, dataHora, dataEHora, cpf, numero, telefone,
    api, baixar, conteudoSeguro, toast, topo, campo, carregando, vazio,
    configurarMascara, parametro, definirParametro, destacar,
  };
})();
