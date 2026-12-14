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
    title: 'A tua conta e idade mínima',
    items: [
      'Tens de ter pelo menos TBD anos para criar conta. Se tiveres menos de 18 anos, deves usar a plataforma apenas com autorização de quem exerce as responsabilidades parentais.',
      'Fornece dados verdadeiros (incluindo a data de nascimento) e mantém o teu e-mail atualizado.',
      'Mantém a palavra-passe segura e não partilhes o acesso à tua conta com outras pessoas.',
      'Não cries contas em nome de terceiros sem autorização nem te faças passar por outra pessoa.',
    ],
  },
  {
    title: 'Grupos e decisões',
    paragraphs: [
      'Cada grupo define as suas próprias regras internas, cargos e decisões. A Tertúlia Zanza fornece apenas as ferramentas técnicas de organização, não participa nas decisões internas dos grupos nem garante que os resultados das votações ou eventos correspondam ao que os membros combinam fora da aplicação.',
    ],
  },
  {
    title: 'Conteúdo e conduta',
    items: [
      'És o único responsável pelo conteúdo que publicas e pelas consequências de o partilhar.',
      'Não publiques conteúdo ilegal, difamatório, ameaçador, discriminatório, de assédio, spam, dados privados de terceiros sem consentimento ou qualquer material que viole direitos de autor ou outros direitos de terceiros.',
      'O Gossip é anónimo para os membros e para a administração, mas continua integralmente sujeito a estas regras.',
      'Mantém o respeito: os grupos são espaços privados de pessoas que se conhecem.',
    ],
  },
  {
    title: 'Moderação e denúncias',
    paragraphs: [
      'Denúncias: Se encontrares conteúdo que viole estes termos ou a lei — incluindo uma publicação anónima de Gossip que te identifique ou exponha sem consentimento — podes denunciá-lo diretamente através da aplicação ou pelo contacto indicado no fim desta página.',
      'Atuação da moderação: A administração da plataforma pode ocultar ou remover qualquer publicação (incluindo Gossip), evento ou elemento de perfil que viole estes termos ou a lei. Cada ocultação de Gossip fica registada internamente com a identificação do moderador e a data.',
      'Limites técnicos do anonimato: Como a base de dados não associa o autor às publicações de Gossip, a moderação atua através da remoção do conteúdo (e, em caso de abuso recorrente num grupo, pode limitar a funcionalidade nesse grupo).',
      'Suspensão de contas: Podemos suspender ou limitar o acesso a contas em caso de violação grave, repetida ou de risco para a segurança de outras pessoas.',
    ],
  },
  {
    title: 'Conteúdo que publicas e propriedade intelectual',
    paragraphs: [
      'Manténs a propriedade total do conteúdo que publicas. Dás à Tertúlia Zanza apenas uma licença limitada, não exclusiva e gratuita para alojar, apresentar e transmitir esse conteúdo aos membros dos grupos onde o publicaste, estritamente para prestar o serviço. Esta licença termina quando o conteúdo é apagado, sem prejuízo das cópias de segurança temporárias e do histórico agregado anónimo descritos na Política de Privacidade.',
      'O nome «Tertúlia Zanza», o design, o código e os restantes elementos da plataforma pertencem ao projeto e não podem ser copiados, modificados ou explorados comercialmente sem autorização.',
    ],
  },
  {
    title: 'Disponibilidade e alterações',
    paragraphs: [
      'Fazemos o possível para manter o serviço disponível e funcional, mas podem ocorrer interrupções técnicas, manutenções ou atualizações. Podemos alterar ou descontinuar funcionalidades, avisando os utilizadores com antecedência sempre que seja razoável.',
    ],
  },
  {
    title: 'Responsabilidade',
    paragraphs: [
      'Na medida máxima permitida pela lei, a Tertúlia Zanza não é responsável pelo conteúdo publicado pelos membros, pelas decisões tomadas nos grupos ou por perdas resultantes de uso indevido da aplicação. Nada nestes termos limita ou exclui os direitos que a lei te garanta enquanto consumidor.',
    ],
  },
  {
    title: 'Terminar a conta',
    paragraphs: [
      'Podes eliminar a tua conta a qualquer momento em O meu perfil → Segurança. Se fores presidente, rei, regente ou presidente interino em funções num grupo, tens primeiro de passar o cargo a outro membro. A eliminação da conta é permanente e bloqueia o acesso de imediato.',
    ],
  },
  {
    title: 'Lei aplicável',
    paragraphs: [
      'Estes termos regem-se pela lei portuguesa. Para a resolução de qualquer litígio são competentes os tribunais portugueses, sem prejuízo das regras imperativas de proteção do consumidor e da competência dos tribunais do teu domicílio.',
    ],
  },
  {
    title: 'Contacto',
    paragraphs: [
      'Contacto provisório: contacto@tertuliazanza.pt — este endereço será substituído pelo contacto definitivo antes do lançamento público.',
    ],
  },
];

const documents = {
  privacy: {
    title: 'Política de Privacidade',
    intro: 'Explicamos que dados tratamos, para quê e que direitos tens. A Tertúlia Zanza foi pensada para guardar o mínimo necessário e para manter o Gossip anónimo.',
    note: 'Os dados de identificação legal, o contacto de privacidade e os prazos de conservação serão confirmados antes do lançamento público. O contacto indicado é provisório.',
    sections: privacy,
  },
  terms: {
    title: 'Termos de Utilização',
    intro: 'As regras para usar a Tertúlia Zanza, participar nos grupos e publicar conteúdo.',
    note: 'Os dados de identificação legal, o contacto definitivo e os valores assinalados como TBD serão confirmados e preenchidos antes do lançamento público. O contacto indicado no final desta página é provisório.',
    sections: terms,
  },
} satisfies Record<LegalDocument, { title: string; intro: string; note: string; sections: Section[] }>;

function SectionBody({ section }: { section: Section }) {
  return (
    <section className="legal-page__section">
      <h2>{section.title}</h2>
      {section.paragraphs?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      {section.items && <ul>{section.items.map((item) => <li key={item}>{item}</li>)}</ul>}
    </section>
  );
}

export function LegalLinks({ current }: { current?: LegalDocument } = {}) {
  return (
    <>
      <a className="button button--quiet" href="#/privacidade"
        aria-current={current === 'privacy' ? 'page' : undefined}>Privacidade</a>
      <a className="button button--quiet" href="#/termos"
        aria-current={current === 'terms' ? 'page' : undefined}>Termos</a>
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
        <strong>Nota provisória.</strong> {content.note}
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
          <LegalLinks current={document} />
        </nav>
      </header>
      <main><LegalPage document={document} /></main>
    </div>
  );
}
