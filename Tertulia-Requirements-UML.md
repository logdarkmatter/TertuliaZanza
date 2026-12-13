# Tertúlia Zanza (TZ) — requirements and UML

Tertúlia Zanza (TZ) is a social app for groups of friends. Anyone with an account can start a group, choose how it is governed, and invite friends. Each group has its own identity, members, decrees, constitution, calendar, and gossip feed. This specification guides development with React, Supabase, and Vercel.

## Implementation slices

The slices describe the product roadmap. See [the hosted architecture](#architecture) for the capabilities currently backed by Supabase.

| Slice | Available features | Acceptance check |
| --- | --- | --- |
| **1. Create, join, and browse** | Create a public or private group with a shareable code, choose its governance model, configure offices, and optionally publish initial rules. Public groups admit immediately from discovery or by code. A private group requires a code and may require approval depending on its model. | A member can join a public presidential group immediately via discovery or code. A private presidential group's invitation starts an admission request and the current president makes the final decision after the required member support. A private Anarchy group admits immediately with a valid code. |
| **2. Manage and publish** | Appoint officeholders, manage delegated powers, view past governments, publish and revise rules, and close groups. | Members can browse a past government's chart and previous rule versions. A group manager archives a group, and a platform administrator can reactivate it. |
| **3. Hold elections and change governance** | Propose and endorse elections, open secret voting once at least 75% of members support the proposal, and apply valid outcomes. | In a group of five, the ballot opens with four distinct endorsements. The group overview tracks the stage and links to the available action. Members see a vote receipt and, once voting closes, the aggregate result. An approved change takes effect and the previous government remains in the history. |
| **4. Schedule events** | Create, edit, and cancel one-off or recurring group events. Filter the calendar, receive notifications, respond to invitations, and discuss individual events. | A notification opens the event where the member can update their RSVP, see confirmed attendees, and manage their own posts. A weekly series shows only its next occurrence in the upcoming list, and its detail lists every materialized date. The discussion remains available after an edit or cancellation. |
| **5. Post gossip and moderate content** | Read the gossip feed, post anonymously, and manage the platform through an administration dashboard. | A member can post again once the next daily window opens. An administrator can hide a post from the dashboard. |

### First slice

1. On **My groups**, users see their memberships and can create or join a group.
2. On **Create group**, the founder sets the profile, visibility, governance model, offices, and optional initial rules. Saving creates the founder's membership, one shareable code, the initial government, and the first versions of the rules provided.
3. On **Discover and join**, a friend can open a public group, enter a valid invitation code, or confirm the prefilled code in a shared link. The group's governance model determines whether the action grants immediate membership or submits an entry request. Repeating the action for a pending request returns the existing request.
4. On the **Group profile**, members can see the group's identity, members, and officeholders. **Invitations** shows the group's code and entry requests. Applicants can follow their own pending or rejected requests.

## Functional requirements

| Area | Requirements |
| --- | --- |
| Accounts and membership | A user can create and join several groups. Each user has one membership record per group, reused if they leave and rejoin. |
| Account profile | Registration requires a name, email, password, date of birth, gender, and nationality. Gender includes a prefer-not-to-say option. Nationality is selected from a country and territory list. Biography is optional. The profile supports editing personal details and changing the password after confirming the current one when set. Password inputs have a visibility toggle, and new-password inputs show guidance. The app shows 18+ status based on the entered date of birth. Group member records only contain the display identity and membership details. |
| Invitations | Each public or private group has one invitation code. The code and sharing controls appear only in **Invitations** for members. The share link preselects the code. Public groups also accept entry actions from discovery. Private groups require a valid code to start. |
| Admission | Public groups grant membership immediately in every governance model. A valid invitation code grants immediate access to private Anarchy groups and starts an admission request in private presidential groups and republics with a king. Current members can submit or change their vote while a request is pending. The threshold is 51% of distinct current members, rounded up to a whole person. Reaching it in votes against rejects the request. The current president or king makes the final decision while votes in favor meet the threshold and can also vote as a member. Final approval grants membership. |
| Identity and creation | Group creation can capture a name, description, anthem, flag, photograph, visibility, and governance model. The overview shows the flag, photograph, anthem player, and member list. Authorized managers can update the media. |
| Governance | Apply the permissions of the active governance model. Creating a presidential group makes the founder its first president. Creating a republic with a king makes the founder its first king. Changing the model later requires a valid vote. |
| Officeholders | Separate the current executive and the executive history. Members can view both, including an organizational chart for each past government. The president and platform administrator can edit a presidential executive. The king and platform administrator can edit a monarchy executive. Each presidency can have multiple ministries, and a ministry can report to another ministry. Preserve dates, roles, reporting relationships, and officeholders in the history. |
| Decrees | The founder can publish zero or more decrees when creating a group. Authorized members can publish new decrees and revise the title or text of existing decrees. The editor supports headings, bold, italics, and lists, with a preview. Members can read published versions, including their publisher and publication date. |
| Constitution | The founder can publish an initial constitution when creating a group. Authorized members publish formatted revisions using the same editor as decrees. Members can read every published version, along with its publisher and publication date. |
| Elections | Any active member can propose or endorse an election to fill offices or change the governance model. A leadership proposal supports selecting eligible candidates individually or all at once. The proposal counts as the author's endorsement. Each current member can endorse it once. A secret ballot opens automatically once distinct endorsements reach at least 75% of current members, rounded up to a whole person. At opening, the app fixes the list of eligible voters. The ballot shows its closing time and confirms receipt. Members see only aggregate totals once the election is counted. The group overview displays the current stage and links to the eligible action or latest result. |
| Zanza de Ouro | The annual award ballot opens automatically on December 1 in Lisbon. The edition freezes its governance model and electorate at opening. In an assembly every current member votes and the winner appears on January 1. In a presidency every current member votes; only the sitting president sees the tally and result, may publish from the close until January 31, and otherwise the result appears on February 1. In a monarchy only councilors vote, except the 2026 edition which keeps the all-member electorate; after the close the king may choose any current member and publish immediately, or the councilors' plurality is published on February 1. A tie, no votes, or a winner who left the group results in no award. Opening alerts target voters, the leader receives a private decision alert, and publication alerts the whole group in the bell and by email. |
| Events | Every group has a calendar with upcoming and past filters. The past list includes cancelled events. Authorized members can manage events, and members receive notifications. Each event has a shareable link, and new notifications open that event directly. A member can answer yes, no, or maybe and change that response. Each member has one response per event. Members can see the response counts and the names of those who answered yes. |
| Recurring events | An event can repeat daily, weekly, monthly, or yearly, with an interval from 1 to 52, optional weekdays for weekly series, and an end by date, occurrence count up to 400, or never. Series materialize ordinary event rows so RSVPs, discussions, polls, and reminders work per occurrence. The upcoming list shows only the next occurrence of each series, and the past list shows its most recent occurrence. The detail lists the series dates. Editing or cancelling offers this occurrence, this and following, or the entire series; past occurrences can only be changed individually. Past occurrences are never rewritten; schedule changes replace future dates and warn that their RSVPs, posts, and polls are lost. Never-ending series are extended 12 months ahead at creation and by a daily cron job. The monthly pattern skips shorter months, and a 29 February yearly pattern only occurs in leap years. |
| Event discussion | Each event has a discussion. Group members can publish text posts and see each post's author and publication time. Members can edit or delete their own posts. Posts remain attached to the event after edits and cancellation. |
| Gossip | Every group has a gossip feed. The feed displays posts without identifying the author. The system enforces a limit of one post per day. |
| Group lifecycle | An authorized group manager can close a group. Closing archives the group, suspends access and new entries, and preserves its records. Platform administrators can archive and reactivate groups from the administration dashboard. |
| Platform administration | A Supabase project administrator assigns this role to an existing account by adding its user UUID to `public.platform_admins`. The hosted dashboard shows groups and member display identities. Administrators can edit executives and archive or reactivate groups. Shared content moderation belongs to the hosted gossip slice. Changing a governance model also requires a valid vote. |

## Governance models

| Model | Who runs the group | Initial setup |
| --- | --- | --- |
| **Anarchy** (`assembly`) | All members participate in running the group as an assembly. | All active members receive the management permissions available under the model. The process for making collective decisions remains open. |
| **Republic with a king** (`monarchy`) | The king makes decisions with advice from councilors. | The founder becomes the first king and can configure council seats. Later succession rules remain open. |
| **Presidential** (`presidential`) | The president runs the group and can delegate powers. The president and platform administrators manage the executive. | The founder becomes the first president. The executive can create as many ministries as it needs, directly under the president or under another ministry. The scope and duration of delegated powers remain open. |

Signed-in users can see the name, description, cover, and member count of public groups in the directory. The member list and internal areas are available to members. Private groups are omitted from discovery. Creating a group requires its name, visibility, and governance model. Creators can provide a description and upload an anthem, flag, and photograph. Authorized group managers can update the media. Offices created for future members remain vacant until they join.

In the prototype, any active member can publish and revise decrees and the constitution in an assembly. The king can publish and revise them in a republic with a king. In a presidential group the president and any member with delegated management powers can publish and revise them. Other active members can read the rules and their version history.

## UML class diagrams

### Membership, governance, and rules

```mermaid
classDiagram
    class Group {
        name
        description
        visibility
        timeZone
        archived
        anthem
        flag
        photo
    }
    class Membership {
        status
        firstJoinedAt
    }
    class Invitation {
        code
    }
    class AdmissionRequest["Admission request"] {
        status
        requestedAt
        resolvedAt
    }
    class AdmissionVote["Admission vote"] {
        vote
    }
    class GovernancePeriod["Governance period"] {
        model
        startsAt
        endsAt
    }
    class ExecutiveMandate["Executive mandate"] {
        startsAt
        endsAt
    }
    class ExecutiveSnapshot["Executive snapshot"] {
        capturedAt
    }
    class OfficeTerm["Term of office"] {
        startsAt
        endsAt
    }
    class Delegation {
        powers
        startsAt
        endsAt
    }
    class ConstitutionVersion["Constitution version"] {
        versionNumber
        text
        publishedAt
    }
    class Decree
    class DecreeVersion["Decree version"] {
        versionNumber
        title
        text
        publishedAt
    }

    User "1" -- "0..*" Membership : joins through
    Group "1" -- "1..*" Membership : has
    Group "1" -- "1" Invitation : offers
    User "1" -- "0..*" AdmissionRequest : submits
    Group "1" -- "0..*" AdmissionRequest : receives
    AdmissionRequest "1" -- "0..*" AdmissionVote : receives
    Membership "1" -- "0..*" AdmissionVote : casts
    Membership "0..1" -- "0..*" AdmissionRequest : decides
    AdmissionRequest "0..*" -- "0..1" Membership : grants
    Group "1" -- "1..*" GovernancePeriod : has
    GovernancePeriod "1" -- "1..*" ExecutiveMandate : contains
    ExecutiveMandate "1" -- "0..*" ExecutiveSnapshot : records
    GovernancePeriod "1" -- "0..*" Office : defines
    Office "0..1" <-- "0..*" Office : reports to
    Office "1" -- "0..*" OfficeTerm : is held through
    Membership "1" -- "0..*" OfficeTerm : holds
    OfficeTerm "1" -- "0..*" Delegation : grants
    Membership "1" -- "0..*" Delegation : receives
    Group "1" -- "0..*" ConstitutionVersion : has
    Membership "1" -- "0..*" ConstitutionVersion : publishes
    Group "1" -- "0..*" Decree : has
    Decree "1" -- "1..*" DecreeVersion : has
    Membership "1" -- "0..*" DecreeVersion : publishes
```

A group has one active governance period. An office can be created while it is still vacant. Current and past officeholders are derived from their terms of office and effective dates. Executive snapshots preserve the office hierarchy and membership of each government so its organizational chart can be viewed later. A user's membership record keeps its historical references after the user leaves the group.

### Elections, events, and gossip

```mermaid
classDiagram
    class Group
    class Membership
    class GovernancePeriod["Governance period"]
    class Election {
        type
        status
        opensAt
        closesAt
    }
    class BallotOption["Ballot option"]
    class ElectionEndorsement["Election endorsement"]
    class EligibleVoter["Eligible voter"] {
        hasVoted
    }
    class GossipQuota["Daily gossip quota"] {
        localDate
    }
    class Notification
    class EventResponse["Event response"] {
        response
    }
    class EventPost["Event post"] {
        text
        publishedAt
        editedAt
    }
    class EventSeries["Event series"] {
        frequency
        interval
        weekdays
        anchorDate
        endsOn
        occurrenceLimit
        active
    }
    class Event {
        date
        time
        cancelled
        seriesException
    }

    Group "1" -- "1..*" GovernancePeriod : has
    GovernancePeriod "1" -- "0..*" Election : governs
    Election "1" -- "0..*" ElectionEndorsement : receives
    Membership "1" -- "0..*" ElectionEndorsement : submits
    Election "1" -- "0..*" BallotOption : offers
    Election "1" -- "0..*" EligibleVoter : registers
    Membership "1" -- "0..*" EligibleVoter : identifies
    Election "1" -- "0..*" Ballot : receives
    Ballot "0..*" --> "1" BallotOption : selects
    Group "1" -- "0..*" Event : schedules
    Group "1" -- "0..*" EventSeries : defines
    EventSeries "1" -- "0..*" Event : materializes
    Event "1" -- "0..*" EventResponse : receives
    Membership "1" -- "0..*" EventResponse : submits
    Event "1" -- "0..*" EventPost : hosts
    Membership "1" -- "0..*" EventPost : publishes
    Event "1" -- "0..*" Notification : triggers
    Membership "1" -- "0..*" Notification : receives
    Group "1" -- "0..*" GossipPost : has
    Membership "1" -- "0..*" GossipQuota : uses
```

A ballot stores the selected option separately from the participation record. A daily quota links a membership to a date, while a gossip post is linked only to its group. This lets the system enforce both limits while keeping votes and posts separate from the identities of the people who submitted them.

## Voting sequence diagram

```mermaid
sequenceDiagram
    actor Member
    participant App as Tertúlia Zanza
    participant Voting as Voting operation
    participant Database

    Member->>App: Propose or endorse an election
    App->>Voting: Record one endorsement for the current member
    Voting->>Database: Count distinct endorsements from current members
    Note over Voting,Database: Open the ballot at 75% support and record eligible voters
    Member->>App: Choose an option and confirm after the ballot opens
    App->>Voting: Submit the election and option with the active session
    Voting->>Database: Validate the election, option, and voter and attempt to record the vote
    alt Election is open and this eligible member has a vote available
        Note over Database: Mark participation and save an anonymous ballot in one transaction
        Database-->>Voting: Commit transaction
        Voting-->>App: Vote recorded
        App-->>Member: Show confirmation
    else Election closed, request invalid, or vote already recorded
        Database-->>Voting: Reject request and roll back transaction
        Voting-->>App: Return the reason
        App-->>Member: Show voting status
    end
```

**Proposed voting flow.** A proposal counts as one endorsement from its author. Require distinct endorsements from at least 75% of the current members. Finalize the options, rules, and eligible voters when the election opens. The database enforces one vote per voter through a conditional update of the participation record. Save the participation marker and ballot in one transaction coordinated with the election's close. The gossip feed uses the same principle with one quota record per membership and day. This proposal applies a separate daily limit to each group and resets it at midnight in the group's time zone.

## Election state diagram

```mermaid
stateDiagram-v2
    state "No effect" as NoEffect
    [*] --> Proposed
    Proposed --> Open : At least 75% of current members endorse
    Open --> Counted : Deadline reached or manager closes early
    Counted --> Applied : Apply valid result
    Counted --> NoEffect : Proposal rejected, election inconclusive, or governance period superseded
    Applied --> [*]
    NoEffect --> [*]
```

An election for office updates the affected terms. A vote approving a new governance model closes the current period and opens the next, with offices and officeholders determined by the transition rules. Apply the outcome and update the history in one transaction while the original governance period is still active. An outcome can be applied only once.

In the local prototype, the proposal sets the duration of the secret ballot. The duration starts once the endorsement threshold is met. The app shows dates and times in the Lisbon time zone and counts expired votes while running or when it next opens. The most recent result is expanded in the elections area. The deployed service can run the deadline processing independently of a user's browser.

## Architecture

- **React** renders the interface and **Vercel** can host it. **Supabase Auth** manages accounts and sessions. **PostgreSQL on Supabase** stores personal profiles with owner-only access. The group functions enforce visibility, membership, office, and platform administrator permissions. [Supabase Auth](https://supabase.com/docs/guides/auth) · [Row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- The hosted workspace shares public discovery, membership, private admission votes and decisions, group identity, the current executive, presidential delegation, archives, and the initial decrees and constitution. Signed-in accounts can join public groups by ID or invitation code. Private Anarchy groups admit immediately by code. Other private groups use the 51% threshold and the final decision of the current president or king.
- The shared schema is applied in order after the profiles migration. `20261201001000_create_shared_groups.sql` adds the group workspace and governance operations. `20261201002000_add_group_admissions.sql` adds joining and approval operations. See the [Supabase setup instructions](README.md#connect-supabase) for both supported migration methods and the administrator assignment procedure.
- Groups created in earlier browser-only versions stay in their original browser storage. Later edits to decrees and constitutions, events and their discussions, and gossip remain scoped to the current account on the current browser. Hosted elections and shared executive history are planned.
- Hosted group media currently lives in the group record. **Supabase Storage** is planned for flags, photographs, and anthems. The proposal uses private storage for files belonging to private groups, with access subject to group permissions. [Supabase storage buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- Planned member, representative, and administrator interfaces use aggregate election results and anonymous posts. The hosted data model should keep ballot and post records separate from identifiable participation records. If anonymity is meant to include platform operators, define how they can access the database and logs.
- Use English for source identifiers, data structures, schema objects, migrations, and technical documentation. Use `snake_case` for PostgreSQL names such as `group_members`, `governance_periods`, and `constitution_versions`. Keep the app's user-facing copy in European Portuguese.

## Open decisions

| When | Decision |
| --- | --- |
| **Before the first slice** | Can assembly members act individually, or do some actions require a collective decision? Should the proposed visibility rules and required fields apply? |
| **Before constitutions and offices** | Can the president temporarily delegate powers or also transfer the office? |
| **Before elections** | Who can stand for election? Which duration bounds, quorum, majority, and tie-breaking rules should the deployed service use? When a group changes its model, how are its first officeholders chosen and when do they take office? Does ballot secrecy extend to platform operators? |
| **Before events** | Who can create and edit events? Do notifications start in the app, or do they also include email and reminders? |
| **Before the gossip feed** | Does the daily limit apply per group or per account across the platform? Who can hide posts? Does anonymity extend to platform operators? |
