'use client'

import { useState } from 'react'
import { Heart, Loader2 } from 'lucide-react'

// -------------------------------------------------------------
// Pesquisa de satisfação com o atendimento de Gente e Cultura.
// Aparece quando a solicitação é CONCLUÍDA. Escala de 1 a 5 corações.
// Usada no Protocolo de Assédio e nas Manifestações.
// -------------------------------------------------------------

export const PERGUNTA_SATISFACAO =
  'Como você avalia o atendimento do time de Gente & Cultura na resolução da sua solicitação?'

const LEGENDA: { n: number; texto: string }[] = [
  { n: 1, texto: '1 coração — Não resolveu.' },
  { n: 2, texto: '2 corações — Resolveu pouco.' },
  { n: 3, texto: '3 corações — Resolveu parcialmente.' },
  { n: 4, texto: '4 corações — Resolveu quase tudo.' },
  { n: 5, texto: '5 corações — Resolveu completamente!' },
]

function Coracoes({
  nota,
  onEscolher,
  tamanho = 26,
}: {
  nota: number
  onEscolher?: (n: number) => void
  tamanho?: number
}) {
  const [hover, setHover] = useState(0)
  const ativo = hover || nota
  return (
    <div className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((i) => {
        const cheio = i <= ativo
        const conteudo = (
          <Heart
            size={tamanho}
            aria-hidden
            className={cheio ? 'text-marca' : 'text-borda-forte'}
            fill={cheio ? 'currentColor' : 'none'}
          />
        )
        if (!onEscolher) return <span key={i}>{conteudo}</span>
        return (
          <button
            key={i}
            type="button"
            onClick={() => onEscolher(i)}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(0)}
            aria-label={`${i} ${i === 1 ? 'coração' : 'corações'}`}
            className="rounded p-0.5 transition-transform hover:scale-110"
          >
            {conteudo}
          </button>
        )
      })}
    </div>
  )
}

export function PesquisaSatisfacao({
  nota,
  avaliadoEm,
  aoAvaliar,
}: {
  nota: number | null
  avaliadoEm?: string | null
  /** Grava a nota (1 a 5). Deve lançar erro se falhar. */
  aoAvaliar: (n: number) => Promise<void>
}) {
  const jaAvaliou = typeof nota === 'number' && nota >= 1
  const [editando, setEditando] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  async function escolher(n: number) {
    setEnviando(true)
    setErro(null)
    try {
      await aoAvaliar(n)
      setEditando(false)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui registrar a sua avaliação.')
    } finally {
      setEnviando(false)
    }
  }

  if (jaAvaliou && !editando) {
    return (
      <div className="mt-3 rounded-xl border border-[#bcd9f7] bg-marca-clara px-4 py-3">
        <p className="text-xs font-semibold text-[#14498a]">Obrigado pela sua avaliação</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Coracoes nota={nota} tamanho={20} />
          <button type="button" onClick={() => setEditando(true)} className="ml-auto text-xs font-medium text-marca hover:underline">
            Reavaliar
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="mt-3 rounded-xl border border-[#bcd9f7] bg-marca-clara px-4 py-3.5">
      <p className="text-sm font-semibold text-[#14498a]">{PERGUNTA_SATISFACAO}</p>
      <div className="mt-2.5">
        {enviando ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-[#14498a]"><Loader2 size={16} className="animate-spin" aria-hidden /> Registrando…</span>
        ) : (
          <Coracoes nota={nota ?? 0} onEscolher={escolher} />
        )}
      </div>
      <ul className="mt-2.5 space-y-0.5">
        {LEGENDA.map((l) => (
          <li key={l.n} className="text-[0.8125rem] leading-5 text-[#14498a]/90">{l.texto}</li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-[#14498a]/80">Sua opinião é importante para que possamos melhorar cada vez mais!</p>
      {erro && <p className="mt-2 text-xs font-medium text-critico">{erro}</p>}
    </div>
  )
}
