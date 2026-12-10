'use client'

import { useEffect, useState } from 'react'
import Link from '@/components/LinkSemPrefetch'
import { ShieldCheck, ArrowLeft, ArrowRight, MessageSquareWarning, Copy, Check, Pencil, Save, X, MessageSquareText, Clock, FileText, Download } from 'lucide-react'
import { configurado } from '@/lib/firebase'
import { getConfig } from '@/lib/fb/publico'
import { observarLogin } from '@/lib/fb/auth'
import {
  PASSOS_PROTOCOLO,
  getMensagensModeloAssedio,
  salvarMensagensModeloAssedio,
  podeEditarAssedio,
  meusRelatosAssedio,
  getDocumentosGcRelato,
  avaliarRelatoAssedio,
  STATUS_RELATO_LABEL,
  MENSAGENS_MODELO_ASSEDIO_PADRAO,
  type MensagensModeloAssedio,
  type RelatoAssedio,
  type AnexoRelatoDoc,
} from '@/lib/fb/assedio'
import { PesquisaSatisfacao } from '@/components/PesquisaSatisfacao'
import { CabecalhoPublico, RodapePublico } from '@/components/CabecalhoPublico'
import { TelaConfiguracao } from '@/components/TelaConfiguracao'

export default function ProtocoloAssedio() {
  const [empresa, setEmpresa] = useState('Soulan Recursos Humanos')

  useEffect(() => {
    if (!configurado()) return
    getConfig().then((c) => setEmpresa(c.empresa_nome)).catch(() => {})
  }, [])

  if (!configurado()) return <TelaConfiguracao />

  return (
    <div className="min-h-screen">
      <CabecalhoPublico empresa={empresa} />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
        <Link
          href="/canal"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-tinta-3 transition-colors hover:text-marca"
        >
          <ArrowLeft size={15} aria-hidden /> Voltar para Compartilhe sua voz
        </Link>

        {/* Cabeçalho */}
        <div className="mt-4 flex items-start gap-3.5">
          <span
            className="flex h-12 w-12 flex-none items-center justify-center rounded-2xl text-white shadow-[0_2px_6px_rgba(26,23,20,0.16)]"
            style={{ background: 'linear-gradient(135deg, #1a4895 0%, #002443 100%)' }}
          >
            <ShieldCheck size={22} strokeWidth={2} aria-hidden />
          </span>
          <div>
            <h1 className="titulo-hero text-[1.75rem] leading-tight text-tinta">
              Protocolo de Prevenção e Enfrentamento ao Assédio e às Condutas Inadequadas
            </h1>
            <p className="mt-2 text-[0.9375rem] leading-6 text-tinta-2">
              A Soulan trata qualquer situação de assédio ou conduta inadequada com seriedade, sigilo e cuidado.
              Abaixo você entende como funciona o nosso fluxo de acolhimento e pode registrar um relato.
            </p>
          </div>
        </div>

        {/* Fluxo em 5 passos */}
        <section className="mt-9">
          <h2 className="titulo-secao text-tinta">Como funciona, passo a passo</h2>
          <ol className="mt-4 space-y-3">
            {PASSOS_PROTOCOLO.map((passo, i) => (
              <li key={passo.titulo} className="cartao-g flex gap-4 p-5">
                <span className="flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-marca-clara text-sm font-bold tabular text-marca-texto">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <div className="min-w-0">
                  <p className="text-[0.9375rem] font-semibold tracking-[-0.012em] text-tinta">{passo.titulo}</p>
                  <p className="mt-1 text-sm leading-6 text-tinta-2">{passo.texto}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* Destaque: Fazer um relato (faixa em largura total) */}
        <section className="mt-9">
          <div
            className="overflow-hidden rounded-2xl text-white shadow-[0_6px_20px_rgba(0,36,67,0.22)]"
            style={{ background: 'linear-gradient(135deg, #1a4895 0%, #002443 100%)' }}
          >
            <div className="flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:gap-6 sm:p-8">
              <span className="flex h-16 w-16 flex-none items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25">
                <MessageSquareWarning size={32} strokeWidth={2} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-2xl font-bold leading-tight tracking-[-0.015em] sm:text-[1.75rem]">
                  Fazer um relato
                </h2>
                <p className="mt-2 max-w-2xl text-[0.9375rem] leading-6 text-white/85">
                  Leva poucos minutos e é recebido em sigilo pela equipe de Gente e Cultura.
                  Você não está sozinha: estamos aqui para acolher, apurar e cuidar de você.
                </p>
              </div>
              <Link
                href="/canal/assedio/relato"
                className="group inline-flex flex-none items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-[0.9375rem] font-semibold text-marca-texto shadow-sm transition-colors hover:bg-plano"
              >
                Começar relato
                <ArrowRight size={18} className="transition-transform group-hover:translate-x-0.5" aria-hidden />
              </Link>
            </div>
          </div>
        </section>

        {/* Acompanhamento dos relatos do próprio autor (só logado e com relatos) */}
        <MeusRelatos />

        {/* Mensagens-modelo logo abaixo do destaque */}
        <section className="mt-5">
          <MensagensModelo />
        </section>
      </main>
      <RodapePublico />
    </div>
  )
}

// -------------------------------------------------------------
// Acompanhamento: quem está logado vê os próprios relatos, o status e as
// respostas de Gente e Cultura. Quem enviou sem login (anônimo) não tem como
// reler aqui — o retorno é feito pelo e-mail informado.
// -------------------------------------------------------------
function MeusRelatos() {
  const [relatos, setRelatos] = useState<RelatoAssedio[] | null>(null)

  useEffect(() => {
    const cancelar = observarLogin((u) => {
      if (!u) { setRelatos(null); return }
      meusRelatosAssedio().then(setRelatos).catch(() => setRelatos(null))
    })
    return cancelar
  }, [])

  if (!relatos || relatos.length === 0) return null

  function aoAvaliar(id: string, nota: number, quando: string) {
    setRelatos((atual) => (atual ?? []).map((r) => (r.id === id ? { ...r, avaliacao: nota, avaliacao_em: quando } : r)))
  }

  return (
    <section className="mt-9">
      <h2 className="titulo-secao text-tinta">Acompanhe os seus relatos</h2>
      <p className="mt-1 text-sm leading-6 text-tinta-2">
        O andamento do que você enviou e as respostas da equipe de Gente e Cultura. Este conteúdo é visível só para você.
      </p>
      <div className="mt-4 space-y-3">
        {relatos.map((r) => (
          <CartaoMeuRelato key={r.id} relato={r} aoAvaliar={(nota, quando) => aoAvaliar(r.id, nota, quando)} />
        ))}
      </div>
    </section>
  )
}

function CartaoMeuRelato({ relato: r, aoAvaliar }: { relato: RelatoAssedio; aoAvaliar: (nota: number, quando: string) => void }) {
  const [docs, setDocs] = useState<AnexoRelatoDoc[]>([])

  useEffect(() => {
    getDocumentosGcRelato(r.id).then(setDocs).catch(() => setDocs([]))
  }, [r.id])

  return (
    <div className="cartao-g p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs text-tinta-3">
          <Clock size={13} aria-hidden /> Enviado em {new Date(r.criado_em).toLocaleDateString('pt-BR')}
        </span>
        <span className="rounded-full bg-marca-clara px-2.5 py-0.5 text-[0.6875rem] font-semibold text-marca-texto">
          {STATUS_RELATO_LABEL[r.status]}
        </span>
      </div>
      <p className="mt-2.5 whitespace-pre-wrap text-sm leading-6 text-tinta-2">{r.relato}</p>

      {r.respostas.length > 0 && (
        <div className="mt-4 border-t border-borda pt-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-tinta-2">
            <MessageSquareText size={13} aria-hidden /> Respostas da equipe de Gente e Cultura
          </p>
          <ul className="space-y-2">
            {r.respostas.map((resp, i) => (
              <li key={i} className="rounded-lg border border-[#bfe3bf] bg-[#eff8ef] p-3">
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#0b5d0b]">{resp.mensagem}</p>
                <p className="mt-1.5 text-[11px] text-[#2f7d2f]">{new Date(resp.criado_em).toLocaleDateString('pt-BR')}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {docs.length > 0 && (
        <div className="mt-4 border-t border-borda pt-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-tinta-2">
            <ShieldCheck size={13} aria-hidden /> Documentos das providências
          </p>
          <div className="flex flex-wrap gap-3">
            {docs.map((a) =>
              a.tipo === 'imagem' ? (
                <a key={a.id} href={a.dados} download={a.nome} className="block" title={a.nome}>
                  <img src={a.dados} alt={a.nome} className="h-24 w-24 rounded-lg border border-borda object-cover" />
                </a>
              ) : (
                <a
                  key={a.id}
                  href={a.dados}
                  download={a.nome}
                  className="inline-flex items-center gap-2 rounded-lg border border-borda-forte bg-white px-3 py-2 text-xs font-medium text-tinta hover:bg-superficie-2"
                  title={a.nome}
                >
                  <FileText size={14} aria-hidden /> <span className="max-w-[12rem] truncate">{a.nome}</span> <Download size={13} className="text-tinta-3" aria-hidden />
                </a>
              ),
            )}
          </div>
        </div>
      )}

      {r.status === 'concluido' && (
        <PesquisaSatisfacao
          nota={r.avaliacao}
          avaliadoEm={r.avaliacao_em}
          aoAvaliar={async (n) => { const quando = await avaliarRelatoAssedio(r.id, n); aoAvaliar(n, quando) }}
        />
      )}
    </div>
  )
}

// -------------------------------------------------------------
// Mensagens-modelo para uso com candidatos. Dois textos prontos com botao de
// copiar. Gente e Cultura (ou Super) pode editar aqui mesmo: o texto pode mudar.
// -------------------------------------------------------------
const CAMPOS_MODELO = [
  { chave: 'aviso_inicial' as const, titulo: 'Aviso importante', apoio: 'No início da conversa' },
  { chave: 'resposta_conduta' as const, titulo: 'Resposta a conduta inadequada', apoio: 'Quando houver desrespeito' },
]

// Copia para a área de transferência. Tenta a API moderna e cai no execCommand
// (funciona quando a API está bloqueada, por exemplo dentro de um iframe).
async function copiarTexto(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texto)
      return true
    }
  } catch {
    // cai no método legado abaixo
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = texto
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-1000px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

function MensagensModelo() {
  const [msgs, setMsgs] = useState<MensagensModeloAssedio>(MENSAGENS_MODELO_ASSEDIO_PADRAO)
  const [podeEditar, setPodeEditar] = useState(false)
  const [copiado, setCopiado] = useState<string | null>(null)

  const [editando, setEditando] = useState(false)
  const [rascunho, setRascunho] = useState<MensagensModeloAssedio>(MENSAGENS_MODELO_ASSEDIO_PADRAO)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    getMensagensModeloAssedio().then(setMsgs).catch(() => {})
    const cancelar = observarLogin((u) => {
      if (!u) { setPodeEditar(false); return }
      podeEditarAssedio().then(setPodeEditar).catch(() => setPodeEditar(false))
    })
    return cancelar
  }, [])

  async function copiar(chave: string, texto: string) {
    const ok = await copiarTexto(texto)
    if (ok) {
      setErro(null)
      setCopiado(chave)
      setTimeout(() => setCopiado((c) => (c === chave ? null : c)), 2000)
    } else {
      setErro('Não consegui copiar automaticamente. Selecione o texto e copie à mão.')
    }
  }

  function abrirEdicao() {
    setRascunho(msgs); setErro(null); setEditando(true)
  }

  async function salvar() {
    setSalvando(true); setErro(null)
    try {
      await salvarMensagensModeloAssedio(rascunho)
      const novo = await getMensagensModeloAssedio()
      setMsgs(novo)
      setEditando(false)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui salvar as mensagens.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="cartao-g p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-marca-clara text-marca">
          <MessageSquareText size={19} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[0.9375rem] font-semibold tracking-[-0.012em] text-tinta">Mensagens-modelo</p>
          <p className="text-[0.8125rem] leading-[1.5] text-tinta-3">Textos prontos para usar com candidatos em processos seletivos.</p>
        </div>
        {podeEditar && !editando && (
          <button
            type="button"
            onClick={abrirEdicao}
            className="flex flex-none items-center gap-1.5 rounded-lg border border-borda-forte px-2.5 py-1.5 text-xs font-medium text-tinta-2 transition-colors hover:border-marca hover:text-marca"
          >
            <Pencil size={13} aria-hidden /> Editar
          </button>
        )}
      </div>

      {erro && <p className="mt-3 rounded-lg border border-[#f0c2c2] bg-[#fdeaea] px-3 py-2 text-sm text-[#8a1f1f]">{erro}</p>}

      <div className="mt-4 grid items-start gap-3 lg:grid-cols-2">
        {CAMPOS_MODELO.map((campo) => (
          <div key={campo.chave} className="flex h-full flex-col rounded-xl border border-borda bg-superficie-2 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-tinta">{campo.titulo}</p>
                <p className="text-xs text-tinta-3">{campo.apoio}</p>
              </div>
              {!editando && (
                <button
                  type="button"
                  onClick={() => copiar(campo.chave, msgs[campo.chave])}
                  className={`flex flex-none items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    copiado === campo.chave ? 'bg-marca-clara text-marca' : 'bg-white text-tinta-2 hover:bg-plano hover:text-marca'
                  }`}
                  aria-label={`Copiar: ${campo.titulo}`}
                >
                  {copiado === campo.chave ? <><Check size={13} aria-hidden /> Copiado</> : <><Copy size={13} aria-hidden /> Copiar</>}
                </button>
              )}
            </div>
            {editando ? (
              <textarea
                value={rascunho[campo.chave]}
                onChange={(e) => setRascunho((r) => ({ ...r, [campo.chave]: e.target.value }))}
                rows={campo.chave === 'resposta_conduta' ? 7 : 4}
                className="mt-2.5 w-full rounded-lg border border-borda bg-white px-3 py-2 text-sm leading-6 text-tinta focus:border-marca focus:outline-none"
              />
            ) : (
              <p className="mt-2.5 whitespace-pre-line text-sm leading-6 text-tinta-2">{msgs[campo.chave]}</p>
            )}
          </div>
        ))}
      </div>

      {editando && (
        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={salvar}
            disabled={salvando}
            className="flex items-center gap-1.5 rounded-lg bg-marca px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-marca-escura disabled:opacity-40"
          >
            <Save size={15} aria-hidden /> {salvando ? 'Salvando…' : 'Salvar'}
          </button>
          <button
            type="button"
            onClick={() => { setEditando(false); setErro(null) }}
            disabled={salvando}
            className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-tinta-3 transition-colors hover:text-tinta disabled:opacity-40"
          >
            <X size={15} aria-hidden /> Cancelar
          </button>
        </div>
      )}
    </div>
  )
}
