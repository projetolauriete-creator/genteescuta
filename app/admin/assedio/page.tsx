'use client'

import { useEffect, useMemo, useState } from 'react'
import { Lock, Paperclip, Mail, Building2, Clock, ChevronDown, Loader2, FileText, Download, Send, MessageSquareText, UploadCloud, ShieldCheck, Heart } from 'lucide-react'
import {
  listarRelatosAssedio,
  getAnexosRelato,
  atualizarStatusRelato,
  responderRelatoAssedio,
  anexarDocumentoGc,
  podeVerRelatosAssedio,
  STATUS_RELATO_LABEL,
  STATUS_RELATO_ORDEM,
  type RelatoAssedio,
  type StatusRelato,
  type AnexoRelatoDoc,
} from '@/lib/fb/assedio'

function lerArquivoDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result ?? ''))
    r.onerror = () => reject(new Error('Falha ao ler o arquivo.'))
    r.readAsDataURL(file)
  })
}
import { CabecalhoPagina, Cartao, Chip, Scorecard, Vazio, Botao, Aviso } from '@/components/ui'

function formatarQuando(iso: string): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

const FAIXA_STATUS: Record<StatusRelato, 'alto' | 'moderado' | 'neutro'> = {
  recebido: 'alto',
  em_apuracao: 'moderado',
  concluido: 'neutro',
  arquivado: 'neutro',
}

export default function PaginaAssedio() {
  const [acesso, setAcesso] = useState<boolean | null>(null)
  const [relatos, setRelatos] = useState<RelatoAssedio[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [fStatus, setFStatus] = useState<'' | StatusRelato>('')
  const [aberto, setAberto] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  function recarregar() {
    return listarRelatosAssedio()
      .then(setRelatos)
      .catch(() => setErro('Não consegui carregar os relatos. Verifique o seu acesso e a conexão.'))
  }

  useEffect(() => {
    let vivo = true
    podeVerRelatosAssedio().then(async (ok) => {
      if (!vivo) return
      setAcesso(ok)
      if (ok) await recarregar()
      setCarregando(false)
    })
    return () => { vivo = false }
  }, [])

  const contagem = useMemo(() => {
    const c: Record<StatusRelato, number> = { recebido: 0, em_apuracao: 0, concluido: 0, arquivado: 0 }
    for (const r of relatos) c[r.status] = (c[r.status] ?? 0) + 1
    return c
  }, [relatos])

  const filtrados = useMemo(
    () => (fStatus ? relatos.filter((r) => r.status === fStatus) : relatos),
    [relatos, fStatus],
  )

  async function mudarStatus(id: string, status: StatusRelato) {
    setBusyId(id)
    setErro(null)
    try {
      await atualizarStatusRelato(id, status)
      setRelatos((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)))
    } catch {
      setErro('Não consegui atualizar o status.')
    } finally {
      setBusyId(null)
    }
  }

  async function responder(id: string, mensagem: string) {
    setErro(null)
    const resposta = await responderRelatoAssedio(id, mensagem)
    setRelatos((prev) =>
      prev.map((r) =>
        r.id === id
          ? { ...r, respostas: [...r.respostas, resposta], status: r.status === 'recebido' ? 'em_apuracao' : r.status }
          : r,
      ),
    )
  }

  if (acesso === false) {
    return (
      <>
        <CabecalhoPagina titulo="Protocolo de Assédio" descricao="Canal restrito à equipe de Gente e Cultura." />
        <div className="p-4 sm:p-6">
          <Aviso tom="alerta" titulo="Acesso restrito">
            Esta caixa de entrada é lida apenas pela conta de Gente e Cultura ou por quem tem o papel
            <strong> Gente e Cultura</strong> no cadastro. Peça a um administrador para incluir esse papel no seu usuário
            (Funcionários e acessos) para passar a receber os relatos aqui.
          </Aviso>
        </div>
      </>
    )
  }

  return (
    <>
      <CabecalhoPagina
        titulo="Protocolo de Assédio"
        descricao="Relatos enviados pelo canal restrito. Trate com sigilo: o retorno à pessoa é feito fora do sistema."
      />

      <div className="space-y-4 p-4 sm:p-6">
        <Aviso tom="info" titulo="Canal confidencial">
          Só você (Gente e Cultura) enxerga esta tela. Os relatos são identificados para que a equipe possa acolher e
          apurar. Nenhum gestor, diretoria ou colaborador vê este conteúdo.
        </Aviso>

        {erro && (
          <p className="rounded-lg border border-[#f0c2c2] bg-[#fdeaea] px-4 py-3 text-sm text-[#8a1f1f]">{erro}</p>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Scorecard rotulo="Total de relatos" valor={relatos.length} />
          <Scorecard
            rotulo="Novos"
            valor={contagem.recebido}
            destaque={contagem.recebido > 0 ? <Chip faixa="alto">Requer ação</Chip> : undefined}
          />
          <Scorecard rotulo="Em apuração" valor={contagem.em_apuracao} />
          <Scorecard rotulo="Concluídos" valor={contagem.concluido} />
        </div>

        <div className="flex flex-wrap gap-2 sem-impressao">
          <FiltroChip ativo={fStatus === ''} onClick={() => setFStatus('')}>
            Todos ({relatos.length})
          </FiltroChip>
          {STATUS_RELATO_ORDEM.map((s) => (
            <FiltroChip key={s} ativo={fStatus === s} onClick={() => setFStatus(s)}>
              {STATUS_RELATO_LABEL[s]} ({contagem[s]})
            </FiltroChip>
          ))}
        </div>

        <Cartao titulo={`${filtrados.length} ${filtrados.length === 1 ? 'relato' : 'relatos'}`} padding={false}>
          {carregando ? (
            <div className="p-6 text-sm text-tinta-3">Carregando…</div>
          ) : filtrados.length === 0 ? (
            <div className="p-4">
              <Vazio
                titulo={relatos.length === 0 ? 'Nenhum relato recebido' : 'Nada com esse filtro'}
                descricao={
                  relatos.length === 0
                    ? 'Quando alguém enviar um relato pelo Protocolo de Assédio, ele aparece aqui.'
                    : 'Nenhum relato corresponde ao filtro escolhido.'
                }
              />
            </div>
          ) : (
            <ul className="divide-y divide-borda">
              {filtrados.map((r) => (
                <CartaoRelato
                  key={r.id}
                  relato={r}
                  aberto={aberto === r.id}
                  onAbrir={() => setAberto(aberto === r.id ? null : r.id)}
                  onStatus={(s) => mudarStatus(r.id, s)}
                  onResponder={(msg) => responder(r.id, msg)}
                  busy={busyId === r.id}
                />
              ))}
            </ul>
          )}
        </Cartao>
      </div>
    </>
  )
}

function ListaAnexos({ anexos }: { anexos: AnexoRelatoDoc[] }) {
  return (
    <div className="flex flex-wrap gap-3">
      {anexos.map((a) =>
        a.tipo === 'imagem' ? (
          <a key={a.id} href={a.dados} download={a.nome} className="block" title={a.nome}>
            <img src={a.dados} alt={a.nome} className="h-28 w-28 rounded-lg border border-borda object-cover" />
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
  )
}

function FiltroChip({ ativo, onClick, children }: { ativo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
        ativo ? 'border-marca bg-marca-clara text-marca-escura' : 'border-borda-forte bg-white text-tinta-2 hover:bg-superficie-2'
      }`}
    >
      {children}
    </button>
  )
}

function CartaoRelato({
  relato,
  aberto,
  onAbrir,
  onStatus,
  onResponder,
  busy,
}: {
  relato: RelatoAssedio
  aberto: boolean
  onAbrir: () => void
  onStatus: (s: StatusRelato) => void
  onResponder: (mensagem: string) => Promise<void>
  busy: boolean
}) {
  const [anexos, setAnexos] = useState<AnexoRelatoDoc[] | null>(null)
  const [carregandoAnexos, setCarregandoAnexos] = useState(false)
  const [resposta, setResposta] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erroResp, setErroResp] = useState<string | null>(null)
  const [subindoDoc, setSubindoDoc] = useState(false)
  const [erroDoc, setErroDoc] = useState<string | null>(null)

  async function enviarResposta() {
    setEnviando(true)
    setErroResp(null)
    try {
      await onResponder(resposta)
      setResposta('')
    } catch (e) {
      setErroResp(e instanceof Error ? e.message : 'Não consegui enviar a resposta.')
    } finally {
      setEnviando(false)
    }
  }

  useEffect(() => {
    if (aberto && anexos === null && !carregandoAnexos) {
      setCarregandoAnexos(true)
      getAnexosRelato(relato.id)
        .then(setAnexos)
        .catch(() => setAnexos([]))
        .finally(() => setCarregandoAnexos(false))
    }
  }, [aberto, relato.id, anexos, carregandoAnexos])

  const anexosPessoa = (anexos ?? []).filter((a) => a.origem !== 'gc')
  const docsEquipe = (anexos ?? []).filter((a) => a.origem === 'gc')

  async function subirDocumento(file: File) {
    setErroDoc(null)
    if (file.size > 900 * 1024) {
      setErroDoc('Arquivo muito grande (máx. ~900 KB). Comprima ou envie um PDF menor.')
      return
    }
    setSubindoDoc(true)
    try {
      const dados = await lerArquivoDataUrl(file)
      const tipo: 'imagem' | 'documento' = file.type.startsWith('image/') ? 'imagem' : 'documento'
      const novo = await anexarDocumentoGc({ id: relato.id, autor_uid: relato.autor_uid }, { tipo, nome: file.name, dados })
      setAnexos((prev) => [...(prev ?? []), novo])
    } catch (e) {
      setErroDoc(e instanceof Error ? e.message : 'Não consegui anexar o documento.')
    } finally {
      setSubindoDoc(false)
    }
  }

  return (
    <li className="px-4 py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button type="button" onClick={onAbrir} className="flex min-w-0 flex-1 items-start gap-2 text-left">
          <ChevronDown
            size={16}
            aria-hidden
            className={`mt-0.5 flex-none text-tinta-3 transition-transform ${aberto ? '' : '-rotate-90'}`}
          />
          <span className="min-w-0">
            <span className="block truncate font-semibold text-tinta">{relato.nome || 'Sem nome'}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-tinta-3">
              <span className="inline-flex items-center gap-1"><Building2 size={12} aria-hidden /> {relato.centro_custo || '-'}</span>
              <span className="inline-flex items-center gap-1"><Clock size={12} aria-hidden /> {formatarQuando(relato.criado_em)}</span>
              {relato.tem_anexo && (
                <span className="inline-flex items-center gap-1 text-marca"><Paperclip size={12} aria-hidden /> {relato.qtd_anexos} anexo{relato.qtd_anexos === 1 ? '' : 's'}</span>
              )}
              {relato.avaliacao != null && (
                <span className="inline-flex items-center gap-1 font-semibold text-marca"><Heart size={12} fill="currentColor" aria-hidden /> {relato.avaliacao}/5</span>
              )}
            </span>
          </span>
        </button>
        <div className="flex-none">
          <Chip faixa={FAIXA_STATUS[relato.status]}>
            {relato.status === 'recebido' ? 'Novo' : STATUS_RELATO_LABEL[relato.status]}
          </Chip>
        </div>
      </div>

      {aberto && (
        <div className="mt-3 space-y-4 border-t border-borda pt-3">
          <div className="rounded-lg bg-superficie-2 p-3.5">
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-tinta">{relato.relato}</p>
          </div>

          {relato.avaliacao != null && (
            <div className="rounded-lg border border-[#bcd9f7] bg-marca-clara px-3.5 py-2.5">
              <p className="text-xs font-semibold text-[#14498a]">Avaliação da pessoa sobre o atendimento</p>
              <div className="mt-1 flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Heart
                    key={i}
                    size={16}
                    aria-hidden
                    fill={i <= relato.avaliacao! ? 'currentColor' : 'none'}
                    className={i <= relato.avaliacao! ? 'text-marca' : 'text-borda-forte'}
                  />
                ))}
                <span className="ml-1.5 text-xs text-[#14498a]">
                  {relato.avaliacao} de 5{relato.avaliacao_em ? ` · avaliado em ${formatarQuando(relato.avaliacao_em)}` : ''}
                </span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-tinta-2">
            <a href={`mailto:${relato.email}`} className="inline-flex items-center gap-1.5 font-medium text-marca hover:underline">
              <Mail size={13} aria-hidden /> {relato.email}
            </a>
          </div>

          {(relato.tem_anexo || carregandoAnexos) && (
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-tinta-2">
                <Paperclip size={13} aria-hidden /> Anexos da pessoa
              </p>
              {carregandoAnexos || anexos === null ? (
                <p className="flex items-center gap-1.5 text-xs text-tinta-3"><Loader2 size={13} className="animate-spin" aria-hidden /> Carregando anexos…</p>
              ) : anexosPessoa.length === 0 ? (
                <p className="text-xs text-tinta-3">Nenhum anexo enviado pela pessoa.</p>
              ) : (
                <ListaAnexos anexos={anexosPessoa} />
              )}
            </div>
          )}

          <div className="rounded-lg border border-borda bg-superficie-2 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-tinta-2">
              <ShieldCheck size={13} aria-hidden /> Documentos da equipe
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-tinta-3">
              Anexe aqui documentos das providências (ex.: boletim de ocorrência). A pessoa vê estes documentos em “Meus relatos”, como prova de que há medidas em andamento.
            </p>
            {docsEquipe.length > 0 && <div className="mt-2.5"><ListaAnexos anexos={docsEquipe} /></div>}
            {erroDoc && <p className="mt-2 text-xs font-medium text-critico">{erroDoc}</p>}
            {relato.autor_uid ? (
              <label className={`mt-2.5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-borda-forte bg-white px-3 py-1.5 text-xs font-semibold text-tinta hover:bg-superficie-2 ${subindoDoc ? 'pointer-events-none opacity-60' : ''}`}>
                {subindoDoc ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <UploadCloud size={13} aria-hidden />}
                {subindoDoc ? 'Enviando…' : 'Anexar documento'}
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  className="hidden"
                  disabled={subindoDoc}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) subirDocumento(f); e.currentTarget.value = '' }}
                />
              </label>
            ) : (
              <p className="mt-2 text-[11px] leading-relaxed text-tinta-3">Relato anônimo (sem login): a pessoa não tem como ver documentos aqui. Use o e-mail de contato.</p>
            )}
          </div>

          <div className="border-t border-borda pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-tinta-2">
              <MessageSquareText size={13} aria-hidden /> Respostas para a pessoa
            </p>
            {relato.respostas.length > 0 ? (
              <ul className="mb-3 space-y-2">
                {relato.respostas.map((r, i) => (
                  <li key={i} className="rounded-lg border border-[#bfe3bf] bg-[#eff8ef] p-3">
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#0b5d0b]">{r.mensagem}</p>
                    <p className="mt-1.5 text-[11px] text-[#2f7d2f]">{r.autor || 'Gente e Cultura'} · {formatarQuando(r.criado_em)}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mb-3 text-xs text-tinta-3">Nenhuma resposta enviada ainda.</p>
            )}

            {relato.autor_uid ? (
              <>
                <textarea
                  value={resposta}
                  onChange={(e) => setResposta(e.target.value)}
                  rows={3}
                  placeholder="Escreva uma resposta de acolhimento ou orientação. A pessoa vê em “Meus relatos”."
                  className="block w-full rounded-lg border border-borda-forte bg-white px-3.5 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:border-marca focus:outline focus:outline-2 focus:outline-offset-[-1px] focus:outline-marca"
                />
                {erroResp && <p className="mt-1 text-xs font-medium text-critico">{erroResp}</p>}
                <div className="mt-2">
                  <Botao onClick={enviarResposta} disabled={enviando || resposta.trim().length < 2} className="!px-3.5 !py-2 !text-xs">
                    {enviando ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Send size={13} aria-hidden />}
                    {enviando ? 'Enviando…' : 'Enviar resposta'}
                  </Botao>
                </div>
              </>
            ) : (
              <p className="rounded-lg border border-[#f2dfae] bg-[#fdf7e7] px-3 py-2 text-xs leading-relaxed text-[#6b4a00]">
                Este relato foi enviado sem login (anônimo no sistema), então não há como a pessoa ler uma resposta aqui.
                Use o e-mail de contato acima para dar retorno.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-borda pt-3">
            <span className="mr-1 text-xs font-medium text-tinta-3">Marcar como:</span>
            {STATUS_RELATO_ORDEM.map((s) => (
              <Botao
                key={s}
                variante={relato.status === s ? 'primario' : 'secundario'}
                onClick={() => onStatus(s)}
                disabled={busy || relato.status === s}
                className="!px-3 !py-1.5 !text-xs"
              >
                {STATUS_RELATO_LABEL[s]}
              </Botao>
            ))}
            {busy && <Loader2 size={14} className="animate-spin text-tinta-3" aria-hidden />}
          </div>

          <p className="flex items-center gap-1.5 text-[11px] text-tinta-3">
            <Lock size={11} aria-hidden /> Conteúdo confidencial. O retorno à pessoa é feito fora do sistema.
          </p>
        </div>
      )}
    </li>
  )
}
