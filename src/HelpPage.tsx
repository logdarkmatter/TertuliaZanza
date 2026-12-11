import { CalendarDays, ChevronDown, Compass, Landmark } from 'lucide-react';
import { Brand } from './Brand';
import './help.css';

const firstSteps = [
  { icon: Compass, title: 'Junta a malta', description: 'Cria um grupo em Os meus grupos, procura um em Descobrir ou usa um código de convite.' },
  { icon: Landmark, title: 'Escolham como se organizam', description: 'Cada grupo pode funcionar como assembleia, presidência ou república com rei.' },
  { icon: CalendarDays, title: 'Façam planos', description: 'Vê a Agenda do grupo para responder a eventos e votar em datas, destinos ou outras decisões do dia a dia.' },
];

const faq = [
  {
    title: 'Conta e grupos',
    questions: [
      {
        title: 'Como crio um grupo?',
        answer: 'Vai a Os meus grupos e escolhe Criar grupo. Define o nome, a visibilidade e o modelo. Podes adicionar uma foto, uma bandeira, um hino e as primeiras regras. Se convidares outra pessoa para a primeira presidência, o grupo fica em Rascunhos até ela aceitar e tu confirmares.',
      },
      {
        title: 'Como entro num grupo?',
        answer: 'Entra num grupo público por Descobrir ou com um código. Nos privados, usa Entrar com código ou abre o link de convite. Numa assembleia privada, o código dá entrada direta. Numa presidência ou república com rei privada, o pedido precisa do apoio de 51% dos membros e da decisão final do titular em funções.',
      },
      {
        title: 'Onde vejo o código de convite ou saio do grupo?',
        answer: 'Abre Convites para copiares o código ou o link. Para sair, usa Sair do grupo na Visão geral. Se fores o presidente ou o rei em funções, passa primeiro o cargo a outro membro em Executivo.',
      },
      {
        title: 'Onde mudo a foto, as iniciais ou a palavra-passe?',
        answer: 'Vai a O meu perfil para atualizar os teus dados, carregar uma foto, personalizar as iniciais ou alterar a palavra-passe. Se esqueceste a palavra-passe, usa Esqueci-me da palavra-passe no ecrã de entrada para veres a opção de recuperação.',
      },
    ],
  },
  {
    title: 'Regras e decisões',
    questions: [
      {
        title: 'Como funcionam os três modelos?',
        answer: 'Na anarquia (assembleia), a gestão é partilhada pelos membros. Na presidência, o presidente propõe até quatro titulares do Conselho Zanza, cada um sujeito a um voto individual. Na república com rei, o rei nomeia até quatro conselheiros. O separador Executivo mostra os cargos atuais e o histórico.',
      },
      {
        title: 'Como se abre uma eleição?',
        answer: 'Uma proposta de eleição para titular ou para mudar o modelo precisa do apoio de pelo menos 75% dos membros para abrir. O voto é anónimo, pode ser feito à distância e os resultados só aparecem no fim. Nas eleições regulares, o prazo do mandato depende da duração de 1 a 12 meses definida pelo grupo.',
      },
      {
        title: 'Como se escolhe a alcunha do presidente cessante?',
        answer: 'Quando termina o mandato e a eleição confirma o sucessor, os membros elegíveis sem cargo no executivo têm três dias para sugerir uma alcunha e dois para votar em segredo. A alcunha mais votada fica no Histórico do Executivo e no percurso do antigo presidente. Em caso de empate, o mandato fica sem alcunha.',
      },
      {
        title: 'Qual é a diferença entre a Constituição e os decretos?',
        answer: 'A Constituição reúne as regras do grupo. Alterá-la exige uma votação anónima com aprovação de dois terços dos membros, e cada versão aprovada fica no histórico. Os decretos tratam de decisões específicas. Nos grupos com titular, ministros ou conselheiros podem propor decretos para aprovação.',
      },
      {
        title: 'Para que servem as moções?',
        answer: 'Na presidência, o presidente pode pedir uma moção de confiança. Uma moção de censura pode ser proposta por um membro com o apoio de outros dois. Pode visar o presidente ou um titular do Conselho. As moções são votadas à distância, com quórum online.',
      },
    ],
  },
  {
    title: 'Eventos e comunidade',
    questions: [
      {
        title: 'Como respondo a um evento ou abro uma votação na Agenda?',
        answer: 'Na Agenda do grupo, abre o evento e escolhe Sim, Não ou Talvez. Nas votações do dia a dia, quem gere a Agenda pode publicar uma pergunta com opções e prazo, com ou sem ligação a um evento. Cada membro elegível tem um voto anónimo e o resultado aparece no fim.',
      },
      {
        title: 'Como crio um evento que se repete?',
        answer: 'Ao criar ou editar um evento, marca «Repetir evento» e escolhe a frequência — diária, semanal, mensal ou anual —, o intervalo e, nas semanas, os dias da semana. Podes terminar a repetição numa data, após um número de ocorrências ou deixá-la sem fim. Na Agenda, os próximos eventos mostram só a próxima data de cada série. Ao abrir uma ocorrência, podes alterar ou cancelar apenas essa data, essa e as seguintes, ou toda a série. Nas ocorrências passadas, só essa data pode ser alterada ou cancelada. Se alterares o padrão, as datas futuras são recriadas e perdem-se as respostas, publicações e votações dessas datas.',
      },
      {
        title: 'Onde vejo as notificações?',
        answer: 'Abre o sino no topo da aplicação. Os avisos levam-te ao evento, pedido de entrada, comunicado, proposta ou votação a que dizem respeito. Podes marcar os avisos como lidos no próprio sino.',
      },
      {
        title: 'Como funciona o Gossip?',
        answer: 'Podes publicar um gossip anónimo por grupo por dia, segundo a hora de Lisboa. Os membros veem o conteúdo sem o nome do autor. Os eventos têm as suas próprias publicações e nelas o autor aparece identificado.',
      },
      {
        title: 'O que é o Zanza de Ouro?',
        answer: 'É o prémio para o membro que mais se destacou nesse ano. A votação abre automaticamente a 1 de dezembro e o voto é anónimo. Na Presidência, todos os membros votam e o presidente divulga o resultado depois do fecho, até 31 de janeiro; se não o fizer, o resultado aparece a 1 de fevereiro. No Reino, os conselheiros votam e o rei escolhe o vencedor; se não decidir até 31 de janeiro, é publicado o mais votado. Na edição de 2026, o Reino mantém o voto de todos os membros; a partir de 2027, só os conselheiros votam. Na Anarquia, todos votam e o resultado aparece a 1 de janeiro. A abertura, a decisão e o resultado são anunciados no sino; o resultado também segue por e-mail.',
      },
    ],
  },
];

export function HelpPage({ signedIn = true }: { signedIn?: boolean }) {
  return (
    <div className="help-page">
      <header className="page-heading help-page__heading">
        <h1>Como funciona a Tertúlia Zanza</h1>
        <p>Um espaço para o teu grupo de amigos combinar planos, tomar decisões e guardar as suas próprias regras.</p>
      </header>

      <section className="help-page__start" aria-labelledby="help-start">
        <h2 id="help-start">Começa por aqui</h2>
        <ul className="help-page__steps">
          {firstSteps.map(({ icon: Icon, title, description }) => (
            <li key={title}>
              <span className="help-page__step-icon"><Icon size={20} aria-hidden="true" /></span>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ul>
        {signedIn && <div className="help-page__actions">
          <a className="button button--primary" href="#/">Os meus grupos</a>
          <a className="button button--quiet" href="#/discover">Descobrir grupos</a>
        </div>}
      </section>

      <section className="help-page__faq" aria-labelledby="help-faq">
        <h2 id="help-faq">Perguntas frequentes</h2>
        {faq.map(({ title, questions }) => (
          <section className="help-page__topic" key={title} aria-label={title}>
            <h3>{title}</h3>
            <div className="help-page__questions">
              {questions.map(({ title, answer }) => (
                <details key={title}>
                  <summary>{title}<ChevronDown size={18} aria-hidden="true" /></summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </section>
        ))}
      </section>
    </div>
  );
}

export function PublicHelpPage({ loginHref = '#/login', registerHref = '#/register' }: { loginHref?: string; registerHref?: string }) {
  return (
    <div className="public-help">
      <header className="public-help__bar">
        <a className="brand" href={loginHref} aria-label="Tertúlia Zanza, entrar"><Brand /></a>
        <nav className="help-page__actions" aria-label="Conta">
          <a className="button button--quiet" href={loginHref}>Entrar</a>
          <a className="button button--primary" href={registerHref}>Criar conta</a>
        </nav>
      </header>
      <main><HelpPage signedIn={false} /></main>
    </div>
  );
}
