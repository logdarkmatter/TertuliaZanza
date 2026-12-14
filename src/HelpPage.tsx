import { CalendarDays, ChevronDown, Compass, Landmark } from 'lucide-react';
import { Brand } from './Brand';
import { LegalLinks } from './LegalPage';
import './help.css';

const firstSteps = [
  { icon: Compass, title: 'Junta a malta', description: 'Cria um grupo em Os meus grupos, procura um em Descobrir ou usa um código de convite.' },
  { icon: Landmark, title: 'Escolham como se organizam', description: 'Cada grupo pode ser uma Anarquia, uma Presidência ou uma República com rei.' },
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
        answer: 'Entra num grupo público por Descobrir ou com um código. Nos privados, usa Entrar com código ou abre o link de convite. Numa Anarquia privada, o código dá entrada direta. Numa Presidência ou República com rei privada, o pedido precisa do apoio de 51% dos membros e da decisão final do titular em funções. Podes acompanhar os teus pedidos em Os meus pedidos de entrada.',
      },
      {
        title: 'Onde vejo o código de convite ou saio do grupo?',
        answer: 'Abre Convites para copiares o código ou o link. Para sair, usa Sair do grupo na Visão geral. Se fores o presidente ou o rei em funções, passa primeiro o cargo a outro membro em Executivo.',
      },
      {
        title: 'Onde mudo os dados da conta, a foto ou a palavra-passe?',
        answer: 'Vai a O meu perfil para atualizar os teus dados, carregar uma foto, personalizar as iniciais, alterar o e-mail ou mudar a palavra-passe. A alteração de e-mail só fica ativa depois de confirmares o link enviado para o novo endereço. Se esqueceste a palavra-passe, usa Esqueci-me da palavra-passe no ecrã de entrada para veres a opção de recuperação.',
      },
      {
        title: 'Como elimino a minha conta?',
        answer: 'Vai a O meu perfil → Segurança → Eliminar conta e escreve ELIMINAR para confirmares. Saís de todos os grupos e os teus dados pessoais são anonimizados; o histórico dos grupos mantém as participações como «Membro eliminado». Se fores presidente, rei, regente ou presidente interino em funções, passa primeiro o cargo a outro membro. A ação é permanente.',
      },
    ],
  },
  {
    title: 'Regras e decisões',
    questions: [
      {
        title: 'Como funcionam os três modelos?',
        answer: 'Na Anarquia, a gestão é partilhada pelos membros. No modelo Presidencial, o presidente propõe até quatro titulares do Conselho Zanza, cada um sujeito a um voto individual. Na República com rei, o rei nomeia até quatro conselheiros. O separador Executivo mostra os cargos atuais e o histórico.',
      },
      {
        title: 'Como se abre uma eleição?',
        answer: 'Uma proposta de eleição para titular ou para mudar o modelo precisa do apoio de pelo menos 75% dos membros para abrir. O voto é anónimo, pode ser feito à distância e os resultados só aparecem no fim. Para vencer, uma opção precisa de mais de metade dos votos expressos; não há quórum. O eleitorado é fixado quando a votação abre. Nas eleições regulares, o prazo do mandato depende da duração de 1 a 12 meses definida pelo grupo.',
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
        answer: 'No modelo Presidencial, o presidente pode pedir uma moção de confiança. Uma moção de censura pode ser proposta por um membro com o apoio de outros dois. Pode visar o presidente ou um titular do Conselho. As moções são votadas à distância e em segredo. Para decidir, precisam de votos de mais de metade dos membros elegíveis na abertura e de maioria simples. Uma confiança aprovada renova o mandato; uma perda ou uma censura aprovada remove o titular.',
      },
      {
        title: 'O que são as Comunicações?',
        answer: 'Em Comunicações, o presidente ou o rei, os ministros ou conselheiros e, na Anarquia, qualquer membro podem publicar comunicados oficiais com título e texto. Os membros recebem um aviso no sino e, quando o envio de e-mail está configurado, o comunicado também chega aos e-mails confirmados. O histórico fica disponível para consulta e pesquisa.',
      },
      {
        title: 'Como funciona a expulsão de um membro?',
        answer: 'Na República com rei, o rei expulsa diretamente. No modelo Presidencial, a expulsão precisa da aprovação do presidente e da maioria do Conselho Zanza elegível. Na Anarquia, precisa de mais de metade dos votos expressos. Quando há votação, esta é secreta e dura 24 horas; o membro em causa não participa. Quem é expulso perde o acesso ao grupo e não pode voltar a entrar. Podes acompanhar as votações em Membros → Expulsões.',
      },
    ],
  },
  {
    title: 'Agenda e eventos',
    questions: [
      {
        title: 'Como respondo a um evento ou abro uma votação na Agenda?',
        answer: 'Na Agenda do grupo, abre o evento e escolhe Sim, Não ou Talvez. No evento vês quem confirmou e as contagens de respostas. Nas votações do dia a dia, quem gere a Agenda pode publicar uma pergunta com 2 a 8 opções e um prazo entre 1 hora e 30 dias, com ou sem ligação a um evento. Cada membro elegível tem um voto anónimo e o resultado, com o eventual vencedor por maioria simples, aparece no fim.',
      },
      {
        title: 'Como crio um evento que se repete?',
        answer: 'Ao criar ou editar um evento, marca «Repetir evento» e escolhe a frequência — diária, semanal, mensal ou anual —, o intervalo e, nas semanas, os dias da semana. Podes terminar a repetição numa data, após um número de ocorrências ou deixá-la sem fim. As séries sem fim são prolongadas automaticamente.',
      },
      {
        title: 'Como altero ou cancelo uma ocorrência?',
        answer: 'Abre a ocorrência e escolhe se queres alterar ou cancelar apenas essa data, essa e as seguintes, ou toda a série. Nas ocorrências passadas, só essa data pode ser alterada ou cancelada. Se mudares o padrão, as datas futuras são recriadas e perdem-se as respostas, publicações e votações dessas datas. Na Agenda, os próximos eventos mostram só a próxima ocorrência de cada série; em Passados, cada série aparece na ocorrência mais recente.',
      },
      {
        title: 'Quem pode criar e gerir eventos e votações?',
        answer: 'Na Anarquia, qualquer membro pode criar, alterar e cancelar eventos e votações. No modelo Presidencial e na República com rei, podem fazê-lo o presidente ou o rei, quem estiver a exercer o cargo e os ministros ou conselheiros. Os restantes membros respondem aos eventos e votam nas votações.',
      },
      {
        title: 'Recebo lembretes dos eventos?',
        answer: 'Se responderes «Sim» a um evento, recebes um lembrete no sino 24 horas antes. Quando o envio de e-mail está configurado, o lembrete também chega por e-mail. Se o evento não tiver hora, o lembrete usa as 09:00 de Lisboa como início.',
      },
      {
        title: 'Onde vejo as notificações?',
        answer: 'Abre o sino no topo da aplicação. Os avisos levam-te ao evento, pedido de entrada, comunicado, proposta ou votação a que dizem respeito. Podes marcar os avisos como lidos no próprio sino. Com o envio de e-mail configurado, os comunicados oficiais, os lembretes de eventos e o resultado do Zanza de Ouro também chegam aos e-mails confirmados.',
      },
      {
        title: 'Como levo um evento para o meu calendário?',
        answer: 'Abre o evento e usa «Exportar .ics» para descarregar o ficheiro ou «Google Calendar» para o abrir diretamente. Numa série, «Exportar série» inclui as ocorrências futuras que ainda não foram canceladas. Também podes partilhar o link do evento ou mostrar o código QR do convite do grupo.',
      },
      {
        title: 'A Agenda principal mostra o quê?',
        answer: 'A Agenda no menu principal reúne os eventos de todos os teus grupos, com filtros Próximos e Passados. Cada grupo tem também a sua própria Agenda, com os eventos e votações desse grupo.',
      },
    ],
  },
  {
    title: 'Comunidade e prémios',
    questions: [
      {
        title: 'Como funciona o Gossip?',
        answer: 'Podes publicar um gossip anónimo por grupo por dia, segundo a hora de Lisboa. Os membros veem o conteúdo sem o nome do autor. Os eventos têm as suas próprias publicações e nelas o autor aparece identificado.',
      },
      {
        title: 'Como funciona a votação do Zanza de Ouro?',
        answer: 'Todos os membros do grupo à data de abertura são candidatos. A votação abre a 1 de dezembro e fecha quando todos os eleitores votarem ou às 23:59 de 31 de dezembro, hora de Lisboa. O voto é anónimo e cada membro elegível vota uma vez. Na Anarquia e no modelo Presidencial, todos os membros votam; na República com rei, só os conselheiros votam — exceto na edição de 2026, em que todos os membros votam. Antes do anúncio, a contagem só é visível para o presidente no modelo Presidencial e para o rei na República com rei; na Anarquia, ninguém a vê.',
      },
      {
        title: 'Quando é divulgado o resultado do Zanza de Ouro?',
        answer: 'Na Anarquia, o resultado aparece a 1 de janeiro. No modelo Presidencial, o presidente pode divulgá-lo até 31 de janeiro; se não o fizer, aparece a 1 de fevereiro. Na República com rei, o rei escolhe o vencedor até 31 de janeiro; se não decidir, é publicado o mais votado a 1 de fevereiro. Empates, votações sem votos e vencedores que já saíram do grupo ficam sem prémio. O resultado fica no Histórico por ano e é anunciado no sino e por e-mail.',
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
          <LegalLinks />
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
          <LegalLinks />
        </nav>
      </header>
      <main><HelpPage signedIn={false} /></main>
    </div>
  );
}
