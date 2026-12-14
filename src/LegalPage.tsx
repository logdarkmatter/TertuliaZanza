import { Brand } from './Brand';
import './legal.css';

export type LegalDocument = 'privacy' | 'terms';

type Section = { title: string; paragraphs?: string[]; items?: string[] };

const updatedAt = '14 de dezembro de 2026';

const privacy: Section[] = [
  {
    title: 'Quem trata os teus dados',
    paragraphs: [
      'A Tertúlia Zanza é um projeto independente de organização de grupos de amigos. O responsável pelo tratamento dos dados é «Tertúlia Zanza», que podes contactar pelo endereço indicado no fim desta página.',
      'Os dados de identificação legal e o contacto de privacidade definitivo serão publicados antes do lançamento público. Até lá, o endereço abaixo é provisório.',
    ],
  },
  {
    title: 'Idade mínima',
    paragraphs: [
      'A Tertúlia Zanza destina-se apenas a utilizadores com idade igual ou superior a TBD. A data de nascimento é recolhida no registo e não recolhemos intencionalmente dados de menores abaixo dessa idade.',
    ],
  },
  {
    title: 'Que dados recolhemos',
    items: [
      'Dados de conta (obrigatórios): nome, e-mail, palavra-passe, data de nascimento, género e nacionalidade.',
      'Dados de perfil (opcionais): iniciais personalizadas, biografia e fotografia de perfil — só são guardados se decidires preenchê-los.',
      'Dados de utilização: grupos a que pertences, cargos, pedidos de entrada, eventos, respostas, votações, publicações, gossip, comunicações e notificações.',
      'Dados técnicos e de rede: sessão, tema claro ou escuro, avisos já lidos e preferências guardadas no teu navegador, bem como registos técnicos padrão de servidor (como endereço IP e tipo de navegador) gerados pelos nossos fornecedores de alojamento para garantir a segurança e o funcionamento do serviço.',
      'Dados de contacto: e-mails operacionais enviados pela plataforma, como confirmações, lembretes e comunicados.',
    ],
  },
  {
    title: 'Para que usamos os dados e com que fundamento',
    items: [
      'Prestar o serviço: criar e gerir a conta, verificar a idade mínima e gerir grupos, eventos, votações e publicações. Fundamento: execução do contrato.',
      'Garantir segurança e moderação: prevenir abuso, proteger a infraestrutura e moderar conteúdo. Fundamento: interesse legítimo na segurança da plataforma e dos membros.',
      'Enviar comunicações operacionais: enviar confirmações e lembretes que pediste ou ativaste. Fundamento: execução do contrato ou consentimento, quando aplicável.',
      'Cumprir obrigações legais: responder a pedidos válidos de autoridades competentes. Fundamento: obrigação legal.',
    ],
  },
  {
    title: 'Gossip anónimo',
    paragraphs: [
      'O Gossip é publicado sem qualquer associação ao autor. A base de dados não guarda quem escreveu cada publicação; guarda apenas um registo técnico diário que impede mais de uma publicação por membro e por grupo no mesmo dia. Este registo é renovado à meia-noite de Lisboa e não é associado ao conteúdo publicado.',
      'Os registos técnicos de servidor (como endereços IP) não são cruzados nem utilizados para identificar autores de publicações no Gossip.',
      'A administração da plataforma pode ocultar publicações e registar a data e o moderador responsável, mas não consegue ver a identidade do autor. Como não existe essa ligação, a eliminação da conta não apaga automaticamente publicações anónimas anteriores; se alguma publicação te identificar ou violar as regras, pede à moderação para a remover.',
    ],
  },
  {
    title: 'Com quem partilhamos',
    items: [
      'Supabase: alojamento da base de dados, autenticação e ficheiros.',
      'Vercel: alojamento e distribuição da aplicação web.',
      'Gmail (Google): envio de confirmações, lembretes e comunicados.',
      'Não vendemos dados pessoais, não partilhamos dados com redes de publicidade nem fazemos publicidade comportamental.',
    ],
  },
  {
    title: 'Transferências internacionais',
    paragraphs: [
      'Alguns fornecedores podem tratar dados fora do Espaço Económico Europeu. Quando isso acontece, garantimos o uso de mecanismos de transferência reconhecidos pelo RGPD, como decisões de adequação ou cláusulas contratuais-tipo.',
    ],
  },
  {
    title: 'Durante quanto tempo guardamos',
    items: [
      'Dados da conta: mantidos enquanto a conta estiver ativa.',
      'Após eliminação da conta: os teus dados pessoais são anonimizados e o acesso é bloqueado de imediato. O histórico dos grupos mantém as participações anteriores identificadas apenas como «Membro eliminado».',
      'Cópias de segurança (backups): cópias técnicas encriptadas de segurança são substituídas e eliminadas definitivamente no prazo máximo de TBD.',
      'Registos operacionais: os registos de entrega de e-mails e registos técnicos de servidor são eliminados ou deixam de estar associados a ti ao fim de TBD.',
      'Registo diário do Gossip: mantido apenas para o controlo do limite diário, sem associação ao conteúdo publicado, e eliminado quando a conta é eliminada.',
      'Votações: os resultados agregados podem manter-se para preservar o histórico dos grupos, sem associação ao teu nome.',
    ],
  },
  {
    title: 'Os teus direitos',
    paragraphs: [
      'Podes pedir acesso, retificação, apagamento, limitação, oposição ou portabilidade dos teus dados, bem como retirar consentimentos que tenhas dado. Respondemos a todos os pedidos no prazo máximo de 1 mês.',
      'Se considerares que os teus dados não estão a ser tratados em conformidade com a lei, tens o direito de apresentar reclamação à Comissão Nacional de Proteção de Dados (CNPD).',
    ],
  },
  {
    title: 'Eliminar a conta',
    paragraphs: [
      'Podes eliminar a tua conta a qualquer momento em O meu perfil → Segurança. Se fores presidente, rei, regente ou presidente interino em funções, tens primeiro de passar o cargo a outro membro do grupo. A eliminação é permanente e remove de imediato o teu acesso à plataforma.',
    ],
  },
  {
    title: 'Cookies e armazenamento local',
    paragraphs: [
      'Não usamos cookies de publicidade, rastreamento ou análise de terceiros. A aplicação utiliza apenas armazenamento local estritamente necessário no teu navegador para manter a sessão iniciada, guardar o tema (claro ou escuro), registar avisos já lidos e outras preferências de funcionamento. Podes limpar estes dados nas definições do navegador, mas algumas funcionalidades podem deixar de funcionar como esperado.',
    ],
  },
  {
    title: 'Segurança',
    paragraphs: [
      'As palavras-passe são protegidas por hash e geridas pelo serviço de autenticação do Supabase. O acesso aos dados de cada grupo é restrito por regras de segurança na base de dados. Nenhum sistema é completamente infalível; se detetares alguma vulnerabilidade ou problema de segurança, contacta-nos de imediato.',
    ],
  },
  {
    title: 'Alterações a esta política',
    paragraphs: [
      'Podemos atualizar esta política para refletir melhorias no serviço ou alterações legais. A data no topo indica a versão em vigor. Alterações relevantes serão comunicadas diretamente na aplicação.',
    ],
  },
  {
    title: 'Contacto',
    paragraphs: [
      'Contacto provisório: privacidade@tertuliazanza.pt — este endereço será substituído pelo contacto definitivo antes do lançamento público.',
    ],
  },
];

const terms: Section[] = [
  {
    title: 'O que é a Tertúlia Zanza',
    paragraphs: [
      'A Tertúlia Zanza é uma aplicação para grupos de amigos criarem os seus próprios espaços, combinarem planos e tomarem decisões. Não é uma rede social pública nem um serviço de emergência.',
      'Ao criares uma conta ou usares a aplicação, aceitas estes termos. Se não concordares, não uses o serviço.',
    ],
  },
  {
    title: 'A tua conta',
    items: [
      'Fornece dados verdadeiros e mantém o e-mail atualizado.',
      'Mantém a palavra-passe segura e não partilhes o acesso à conta.',
      'Não cries contas para outras pessoas nem te faças passar por alguém.',
      'Se fores menor, usa a plataforma apenas com autorização de quem exerce as responsabilidades parentais.',
    ],
  },
  {
    title: 'Grupos e decisões',
    paragraphs: [
      'Cada grupo define as suas regras, cargos e decisões. A plataforma fornece as ferramentas, mas não participa nas decisões internas dos grupos nem garante que os resultados correspondam ao que foi combinado fora da aplicação.',
    ],
  },
  {
    title: 'Conteúdo e conduta',
    items: [
      'És responsável pelo conteúdo que publicas e pelas consequências de o partilhar.',
      'Não publiques conteúdo ilegal, ameaçador, discriminatório, de assédio, spam ou que viole direitos de terceiros.',
      'O Gossip é anónimo para os membros, mas continua sujeito a estas regras e a moderação.',
      'Mantém o respeito: os grupos são espaços privados de pessoas que se conhecem.',
    ],
  },
  {
    title: 'Moderação',
    paragraphs: [
      'A administração da plataforma pode ocultar publicações de Gossip que violem estes termos ou a lei. Cada ocultação fica registada com o moderador e a data. A moderação não revela o autor da publicação.',
      'Podemos suspender ou limitar o acesso em caso de abuso grave, repetido ou de risco para outras pessoas.',
    ],
  },
  {
    title: 'Conteúdo que publicas',
    paragraphs: [
      'Manténs a propriedade do teu conteúdo. Dás à Tertúlia Zanza uma licença limitada para o alojar, mostrar e transmitir aos membros dos grupos onde o publicaste, apenas para prestar o serviço. Esta licença termina quando o conteúdo é apagado, sem prejuízo das cópias de segurança e do histórico agregado.',
    ],
  },
  {
    title: 'Disponibilidade e alterações',
    paragraphs: [
      'Fazemos o possível para manter o serviço disponível, mas podem existir interrupções, manutenção ou alterações. Podemos descontinuar funcionalidades, avisando quando for razoável.',
    ],
  },
  {
    title: 'Responsabilidade',
    paragraphs: [
      'Na medida permitida pela lei, não somos responsáveis pelo conteúdo publicado por membros, pelas decisões dos grupos ou por perdas resultantes de uso indevido da aplicação. Nada nestes termos limita direitos que a lei te garanta enquanto consumidor.',
    ],
  },
  {
    title: 'Terminar a conta',
    paragraphs: [
      'Podes eliminar a conta em O meu perfil → Segurança. Se fores presidente, rei, regente ou presidente interino em funções, tens primeiro de passar o cargo. Podemos suspender contas que violem estes termos ou a lei.',
    ],
  },
  {
    title: 'Lei aplicável',
    paragraphs: [
      'Estes termos regem-se pela lei portuguesa. Os tribunais portugueses são competentes, sem prejuízo das regras de proteção do consumidor e da competência dos tribunais do teu domicílio.',
    ],
  },
  {
    title: 'Contacto',
    paragraphs: [
      'Contacto provisório: privacidade@tertuliazanza.pt — este endereço será substituído pelo contacto definitivo antes do lançamento público.',
    ],
  },
];

const documents = {
  privacy: {
    title: 'Política de Privacidade',
    intro: 'Explicamos que dados tratamos, para quê e que direitos tens. A Tertúlia Zanza foi pensada para guardar o mínimo necessário e para manter o Gossip anónimo.',
    sections: privacy,
  },
  terms: {
    title: 'Termos de Utilização',
    intro: 'As regras para usar a Tertúlia Zanza, participar nos grupos e publicar conteúdo.',
    sections: terms,
  },
} satisfies Record<LegalDocument, { title: string; intro: string; sections: Section[] }>;

function SectionBody({ section }: { section: Section }) {
  return (
    <section className="legal-page__section">
      <h2>{section.title}</h2>
      {section.paragraphs?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      {section.items && <ul>{section.items.map((item) => <li key={item}>{item}</li>)}</ul>}
    </section>
  );
}

export function LegalLinks() {
  return (
    <>
      <a className="button button--quiet" href="#/privacidade">Privacidade</a>
      <a className="button button--quiet" href="#/termos">Termos</a>
    </>
  );
}

export function LegalPage({ document }: { document: LegalDocument }) {
  const content = documents[document];
  return (
    <article className="legal-page" aria-labelledby="legal-title">
      <header className="legal-page__heading">
        <p className="legal-page__eyebrow">Tertúlia Zanza</p>
        <h1 id="legal-title">{content.title}</h1>
        <p>{content.intro}</p>
        <p className="legal-page__updated">Última atualização: {updatedAt}</p>
      </header>
      <aside className="legal-page__note">
        <strong>Nota provisória.</strong> Os dados de identificação legal, o contacto de privacidade e os prazos de conservação serão confirmados antes do lançamento público. O contacto indicado é provisório.
      </aside>
      <div className="legal-page__body">
        {content.sections.map((section) => <SectionBody key={section.title} section={section} />)}
      </div>
      <nav className="legal-page__switch" aria-label="Outros documentos legais">
        {document === 'privacy'
          ? <a href="#/termos">Ler os Termos de Utilização</a>
          : <a href="#/privacidade">Ler a Política de Privacidade</a>}
        <a href="#/help">Voltar à ajuda</a>
      </nav>
    </article>
  );
}

export function PublicLegalPage({ document, loginHref = '#/login', registerHref = '#/register' }: {
  document: LegalDocument;
  loginHref?: string;
  registerHref?: string;
}) {
  return (
    <div className="public-help legal-public">
      <header className="public-help__bar">
        <a className="brand" href={loginHref} aria-label="Tertúlia Zanza, entrar"><Brand /></a>
        <nav className="help-page__actions" aria-label="Conta">
          <a className="button button--quiet" href={loginHref}>Entrar</a>
          <a className="button button--primary" href={registerHref}>Criar conta</a>
        </nav>
      </header>
      <main><LegalPage document={document} /></main>
    </div>
  );
}
