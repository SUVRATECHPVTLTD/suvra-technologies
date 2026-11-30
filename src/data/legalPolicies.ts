import { SITE_CONFIG } from '../config/site.ts';
import type { LegalPolicyDocument, LegalPolicySlug } from '../types/legal.ts';

function buildPolicyMailtoHref(subject: string, bodyTemplate: string): string {
  return `mailto:${SITE_CONFIG.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyTemplate)}`;
}

export { buildPolicyMailtoHref };

export const LEGAL_POLICIES: Record<LegalPolicySlug, LegalPolicyDocument> = {
  'privacy-policy': {
    policyId: 'SUVRA-POL-PRIVACY',
    slug: 'privacy-policy',
    route: '/privacy-policy',
    title: 'Privacy Policy',
    shortLabel: 'Privacy Policy',
    eyebrow: 'Trust Center · Privacy & Personal Data',
    seoTitle: 'Privacy Policy — Suvra Technologies',
    seoDescription:
      'Transparent Privacy Policy for Suvra Technologies covering enquiry information, minimal browser storage, communication channels, individual rights, and privacy assistance.',
    version: '0.2.0-draft',
    commercialApproval: 'pending_confirmation',
    legalReviewStatus: 'pending_counsel_review',
    publicationStatus: 'draft_preview',
    reviewStatus: 'pending_review',
    reviewStatusLabel: 'Pending Legal Review',
    reviewNoticeTitle: 'Policy Review Notice',
    reviewNoticeBody:
      'This Privacy Policy is published transparently for inspection while undergoing formal Indian legal review and executive confirmation. Until reviewed and approved, it carries no effective date.',
    effectiveDate: null,
    lastSubstantiveUpdate: '2026-11-29',
    isIndexable: false,
    versionHistory: [
      {
        version: '0.1.0-draft',
        date: '2026-11-29',
        summary: 'Initial 19-section draft policy structure created for Trust Center.',
      },
      {
        version: '0.2.0-draft',
        date: '2026-11-29',
        summary:
          'Expanded to 23 customer-facing sections removing technical jargon, aligning DPDP Rules 2025 / IT Act transition details, and adding full request actions.',
      },
    ],
    summary:
      'Explains how Suvra Technologies handles contact and project enquiry details, technical delivery logs, minimal browser preference storage, communication channels, and your privacy rights.',
    actionPanelTitle: 'Privacy & Data Assistance Requests',
    actionPanelIntro:
      'Need to access, correct, delete, withdraw consent, or ask a question about information you shared with us? Use any structured request option below to contact our team directly.',
    actions: [
      {
        id: 'privacy-access',
        label: 'Request Data Access',
        description: 'Ask for a summary of personal contact details shared with us in prior communications.',
        subject: 'Privacy Request — Data Access | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies,\n\nI would like to request confirmation and a summary of personal contact details associated with my earlier communications.\n\nFull Name:\nEmail or Phone Used Earlier:\nAdditional Context:\n',
      },
      {
        id: 'privacy-correction',
        label: 'Request Correction or Update',
        description: 'Update inaccurate business contact or project enquiry particulars.',
        subject: 'Privacy Request — Data Correction | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies,\n\nPlease update or correct the following personal or business contact details.\n\nFull Name:\nInformation to Update:\nCorrected Value:\n',
      },
      {
        id: 'privacy-deletion',
        label: 'Request Data Deletion',
        description: 'Request erasure of prior correspondence where statutory or contractual retention does not apply.',
        subject: 'Privacy Request — Data Deletion | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies,\n\nI request deletion of personal data from my earlier enquiries, subject to legal or invoicing record obligations.\n\nFull Name:\nContact Email or Phone:\nDetails:\n',
      },
      {
        id: 'privacy-withdraw',
        label: 'Withdraw Consent',
        description: 'Opt out of project follow-ups or discretionary enquiry communications.',
        subject: 'Privacy Request — Withdraw Consent | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies,\n\nPlease record my withdrawal of consent for follow-up correspondence regarding my previous enquiry.\n\nFull Name:\nContact Email or Phone:\n',
      },
      {
        id: 'privacy-concern',
        label: 'Raise a Privacy Concern',
        description: 'Report a privacy question or concern directly to company leadership.',
        subject: 'Privacy Concern | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies,\n\nI would like to raise a privacy question or concern.\n\nFull Name:\nPreferred Contact:\nDescription:\n',
      },
      {
        id: 'general-enquiry',
        label: 'General Enquiry',
        description: 'Send a general corporate or policy question to our verified email desk.',
        subject: 'General Enquiry | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies,\n\nI have a general question regarding your services or policies.\n\nFull Name:\nMessage:\n',
      },
    ],
    sections: [
      {
        id: 'introduction-and-scope',
        number: '01',
        heading: 'Introduction and Scope',
        paragraphs: [
          `Suvra Technologies ("we", "our", "us") is a Technology & Innovation Company established in ${SITE_CONFIG.establishedYear} and headquartered at ${SITE_CONFIG.headquarters}. This Privacy Policy explains how we collect, use, protect, and respect personal and business information when you visit our website or communicate with us.`,
          `For transparency, SUVRIXA is an independent local student second-hand book initiative founded separately by ${SITE_CONFIG.founderName} and is distinct from Suvra Technologies' commercial technology services and privacy practices.`,
        ],
      },
      {
        id: 'personal-information-voluntarily-provided',
        number: '02',
        heading: 'Personal Information Voluntarily Provided',
        paragraphs: [
          'You may browse our informational pages without registering an account or submitting personal details. When you voluntarily use our Contact or Start a Project workflows, email us, call us, or message our business WhatsApp, you may provide contact details such as your full name, email address, and phone or WhatsApp number.',
          'During the current website phase, the online enquiry workflow validates entries on your device and prepares an email or WhatsApp message draft for you to review and send directly—rather than transmitting form entries to an active website database.',
        ],
      },
      {
        id: 'business-and-project-information',
        number: '03',
        heading: 'Business and Project Information',
        paragraphs: [
          'When evaluating a potential engagement, you may share organization names, service interests, functional requirements, desired timelines, and indicative budget bands in Indian Rupees (INR).',
          'Please avoid sending confidential source code, credentials, government identity documents, or payment details through initial public enquiry forms before mutual confidentiality terms are agreed.',
        ],
      },
      {
        id: 'actual-technical-data-collection',
        number: '04',
        heading: 'Actual Technical Data Collection',
        paragraphs: [
          'When your browser loads pages from our web hosting and edge security infrastructure, standard network request information—such as IP address, browser user-agent, requested page path, referrer, and timestamp—may be processed automatically for secure HTTPS delivery, routing, and abuse prevention.',
          'We do not run behavioral advertising trackers, third-party remarketing pixels, or cross-site analytics profiling scripts on this website today.',
        ],
      },
      {
        id: 'purposes-of-processing',
        number: '05',
        heading: 'Purposes of Processing',
        paragraphs: [
          'Any personal or business contact information you directly share with us is used strictly for clear, legitimate business purposes:',
        ],
        bullets: [
          'Responding to project enquiries, consultation requests, and general questions.',
          'Reviewing technical feasibility and preparing written proposals or INR quotations.',
          'Delivering, administering, and supporting contracted software, web, mobile, AI, design, or cloud projects.',
          'Meeting applicable legal, invoicing, accounting, and security obligations.',
        ],
      },
      {
        id: 'legal-grounds-and-consent',
        number: '06',
        heading: 'Applicable Legal Grounds and Consent',
        paragraphs: [
          'We process voluntarily submitted contact and enquiry information based on your explicit action and consent in reaching out to us, to take pre-contractual steps at your request, to perform a signed client agreement, or to satisfy applicable statutory obligations.',
          'This draft policy is structured alongside applicable Indian frameworks including the Information Technology Act, 2000 (and applicable security rules during their transitional applicability) and the phased provisions of the Digital Personal Data Protection Act, 2023 and DPDP Rules, 2025, subject to formal legal review.',
        ],
      },
      {
        id: 'data-minimization',
        number: '07',
        heading: 'Data Minimization',
        paragraphs: [
          'We collect only the minimal information needed to understand your request and communicate reliably. We do not request unrelated personal identity numbers, payment card details, or excessive background data on informational website pages.',
        ],
      },
      {
        id: 'cookies-and-local-storage',
        number: '08',
        heading: 'Cookies and Local Storage',
        paragraphs: [
          'Our website sets zero advertising or behavioral tracking cookies today. We use browser localStorage strictly for one interface preference—remembering whether you selected Light Mode or Dark Mode (key: "suvra-theme").',
          'Browser localStorage is local device storage rather than an HTTP cookie sent automatically on network requests. Please review our Cookie Policy for complete details.',
        ],
      },
      {
        id: 'email-and-whatsapp-communication',
        number: '09',
        heading: 'Communication Through Email and WhatsApp',
        paragraphs: [
          `If you reach out via our verified business email (${SITE_CONFIG.email}), telephone (${SITE_CONFIG.phoneDisplay}), or official WhatsApp channel, your messages are handled within our corresponding email or messaging service environment.`,
          'WhatsApp is an independent third-party messaging service governed by its own privacy policy and security practices.',
        ],
      },
      {
        id: 'service-providers-and-sharing',
        number: '10',
        heading: 'Service Providers and Data Sharing',
        paragraphs: [
          'We do not sell, rent, or trade your personal information to data brokers or marketing networks. Where necessary to operate our business communications or deliver hosting and cloud services, strictly scoped operational providers (such as edge web hosting, DNS/security filtering, and business email services) process technical data under their respective terms.',
          'If future backend storage, automated enquiry databases, object storage, or cloud AI services are integrated in a later release, this Privacy Policy will be updated transparently before activation.',
        ],
      },
      {
        id: 'confidentiality',
        number: '11',
        heading: 'Confidentiality',
        paragraphs: [
          'Requirements, business workflows, and exploratory scoping notes you share with us in good faith are treated as confidential commercial communications used only to evaluate or perform work for you.',
          'Where formal NDA covenants are required prior to detailed technical discovery, clients may request an executed Non-Disclosure Agreement before sharing sensitive files.',
        ],
      },
      {
        id: 'data-security',
        number: '12',
        heading: 'Data Security',
        paragraphs: [
          'We implement reasonable technical and organizational safeguards—including encrypted HTTPS delivery, strict input validation, zero public bundle exposure of private customer records, and least-privilege access discipline.',
          'While we take care to protect communications and systems responsibly, no internet transmission or electronic storage environment can ever be guaranteed 100% immune from security threats.',
        ],
      },
      {
        id: 'data-retention',
        number: '13',
        heading: 'Data Retention',
        paragraphs: [
          'Personal details from exploratory enquiries are kept only as long as reasonably necessary to respond to your request, maintain active business communication, or satisfy statutory Indian tax, accounting, and dispute-resolution obligations where an engagement proceeds.',
        ],
      },
      {
        id: 'data-deletion',
        number: '14',
        heading: 'Data Deletion',
        paragraphs: [
          'You may request deletion of personal contact records from previous email or messaging enquiries at any time, subject to legal or billing records we are legally required to preserve.',
        ],
      },
      {
        id: 'individual-privacy-rights',
        number: '15',
        heading: 'Individual Privacy Rights',
        paragraphs: [
          'Subject to applicable law, individuals communicating with us may ask for confirmation of personal data held from their interactions, request a summary of such details, ask us to correct inaccurate contact information, request erasure, or raise a privacy concern.',
        ],
      },
      {
        id: 'consent-withdrawal',
        number: '16',
        heading: 'Consent Withdrawal',
        paragraphs: [
          'Where our follow-up communication relies on your consent, you may withdraw that consent at any time by writing to ofclsuvratech@gmail.com or using the consent-withdrawal action below. Withdrawing consent does not invalidate lawful processing completed earlier or affect active contractual obligations.',
        ],
      },
      {
        id: 'grievance-handling',
        number: '17',
        heading: 'Grievance Handling',
        paragraphs: [
          `If you have any privacy concern, correction request, or complaint, please write to ${SITE_CONFIG.email} or call ${SITE_CONFIG.phoneDisplay}. Where required by law, designated statutory grievance officer details will be formally published upon legal finalization.`,
          'We aim to acknowledge privacy and service complaints promptly—targeting acknowledgement within 48 hours—while you also retain full access to statutory remedies available under applicable Indian law.',
        ],
      },
      {
        id: 'childrens-data',
        number: '18',
        heading: "Children's Data",
        paragraphs: [
          'Suvra Technologies offers B2B and professional technology services and does not knowingly solicit personal information from individuals under 18 years of age. If a minor has shared personal details without appropriate guardian authorization, please notify us so we can review and remove those records promptly.',
        ],
      },
      {
        id: 'international-processing',
        number: '19',
        heading: 'International Processing Where Applicable',
        paragraphs: [
          'From our headquarters in Bihar, India, we collaborate with clients both across India and internationally. Standard edge web delivery and cloud email routing may process encrypted communications across international server locations.',
          'Cross-border client engagements requiring specific regional data handling terms can address them directly in a written project contract or Data Processing Agreement.',
        ],
      },
      {
        id: 'ai-assistant-privacy',
        number: '20',
        heading: 'AI Assistant Privacy',
        paragraphs: [
          'The on-site informational assistant currently runs solely in local FAQ mode inside your active browser session. Questions entered there are not sent to external generative AI providers and are not saved in browser storage.',
          'Should remote AI assistance be introduced in the future, clear updated notices and processing safeguards will be added here before enabling it, and confidential client data will never be sent to AI providers without an appropriate legal basis and protections.',
        ],
      },
      {
        id: 'security-incident-handling',
        number: '21',
        heading: 'Security Incident Handling',
        paragraphs: [
          'If we become aware of a verified security incident affecting personal data under our control, we will investigate promptly, contain unauthorized access, assess impact, and notify affected individuals and relevant authorities where required by applicable law.',
        ],
      },
      {
        id: 'policy-changes',
        number: '22',
        heading: 'Policy Changes',
        paragraphs: [
          'We may revise this Privacy Policy to reflect operational updates, newly activated backend capabilities, or legal developments. Material updates apply prospectively from their published effective date and do not retroactively diminish privacy commitments in existing signed contracts.',
        ],
      },
      {
        id: 'contact-information',
        number: '23',
        heading: 'Contact Information',
        paragraphs: [
          `${SITE_CONFIG.companyName} · Founder & CEO: ${SITE_CONFIG.founderName}`,
          `Address: ${SITE_CONFIG.headquarters} · Email: ${SITE_CONFIG.email} · Phone: ${SITE_CONFIG.phoneDisplay}.`,
        ],
      },
    ],
  },

  'terms-and-conditions': {
    policyId: 'SUVRA-POL-TERMS',
    slug: 'terms-and-conditions',
    route: '/terms-and-conditions',
    title: 'Terms & Conditions',
    shortLabel: 'Terms & Conditions',
    eyebrow: 'Trust Center · Website & Commercial Terms',
    seoTitle: 'Terms & Conditions — Suvra Technologies',
    seoDescription:
      'Original Terms & Conditions framework for Suvra Technologies covering website usage, written proposals, SOW governance, IP protection, AI limits, refunds, and dispute resolution.',
    version: '0.2.0-draft',
    commercialApproval: 'pending_confirmation',
    legalReviewStatus: 'pending_counsel_review',
    publicationStatus: 'draft_preview',
    reviewStatus: 'pending_review',
    reviewStatusLabel: 'Pending Legal Review',
    reviewNoticeTitle: 'Policy Review Notice',
    reviewNoticeBody:
      'These Terms & Conditions are published as a structured pre-publication draft pending formal Indian legal counsel review and executive confirmation. Commercial engagements are governed strictly by executed written agreements.',
    effectiveDate: null,
    lastSubstantiveUpdate: '2026-11-29',
    isIndexable: false,
    versionHistory: [
      {
        version: '0.1.0-draft',
        date: '2026-11-29',
        summary: 'Initial 28-section commercial terms draft.',
      },
      {
        version: '0.2.0-draft',
        date: '2026-11-29',
        summary:
          'Refined 34-point comprehensive contractual framework protecting client IP ownership, confidential showcases, non-excludable consumer remedies, and neutral Indian dispute resolution.',
      },
    ],
    summary:
      'Sets clear expectations for accessing this website and establishes standard principles for written proposals, Statements of Work, intellectual property, confidentiality, service boundaries, and fair dispute resolution.',
    sections: [
      {
        id: 'website-usage',
        number: '01',
        heading: 'Website Usage and Informational Scope',
        paragraphs: [
          `By accessing or browsing the website of ${SITE_CONFIG.companyName} ("we", "our", "us"), you agree to follow these Terms & Conditions. All service descriptions, architectural blueprints, and conceptual examples displayed publicly are informational overviews and do not create a binding delivery contract until confirmed in writing.`,
        ],
      },
      {
        id: 'acceptable-use',
        number: '02',
        heading: 'Acceptable Use',
        paragraphs: [
          'You agree to use this website solely for legitimate informational and business communication purposes. Automated scraping, vulnerability probing without permission, denial-of-service attempts, malicious code submission, or impersonation of Suvra Technologies is prohibited.',
        ],
      },
      {
        id: 'lawful-service-requests',
        number: '03',
        heading: 'Lawful Service Requests',
        paragraphs: [
          'Suvra Technologies undertakes software, web, mobile, AI, digital growth, and consulting engagements strictly for lawful purposes. We reserve the right to decline enquiries involving deceptive practices, intellectual property infringement, unauthorized surveillance, or unlawful activities.',
        ],
      },
      {
        id: 'written-proposals',
        number: '04',
        heading: 'Written Proposals and Quotations',
        paragraphs: [
          'Formal project pricing, deliverables, assumptions, and timelines are communicated exclusively through written proposals and quotations issued in Indian Rupees (INR / ₹) unless explicitly agreed otherwise for an international engagement.',
        ],
      },
      {
        id: 'project-agreements',
        number: '05',
        heading: 'Project Agreements and SOW Precedence',
        paragraphs: [
          'Every paid engagement is governed by a mutually agreed written agreement—such as a Master Service Agreement (MSA), Statement of Work (SOW), or accepted written Proposal. If a specific term in a signed client contract differs from these general website Terms, the signed contract takes precedence for that engagement.',
        ],
      },
      {
        id: 'scope-of-work',
        number: '06',
        heading: 'Scope of Work',
        paragraphs: [
          'Each SOW specifies included features, platforms, integrations, exclusion boundaries, and acceptance standards so both client and engineering team share clear expectations prior to execution.',
        ],
      },
      {
        id: 'project-milestones',
        number: '07',
        heading: 'Project Milestones',
        paragraphs: [
          'Engagements are structured into defined stages—typically Discovery, Design, Engineering, Quality Verification, and Launch—paired with clear milestone review points and corresponding billing events.',
        ],
      },
      {
        id: 'client-responsibilities',
        number: '08',
        heading: 'Client Responsibilities',
        paragraphs: [
          'Clients are responsible for designating an authorized point of contact, supplying accurate business rules and content, reviewing milestone deliverables promptly, and maintaining lawful rights over materials provided to us.',
        ],
      },
      {
        id: 'dependencies-and-approvals',
        number: '09',
        heading: 'Dependencies and Approvals',
        paragraphs: [
          'Progress often depends on timely access to domains, hosting environments, brand assets, third-party API accounts, and written approvals at milestone gates. Delays in external dependencies extend affected schedules fairly without penalizing Suvra Technologies.',
        ],
      },
      {
        id: 'project-timelines',
        number: '10',
        heading: 'Project Timelines',
        paragraphs: [
          'Delivery dates stated in proposals represent good-faith estimates anchored to the agreed scope and dependency schedule, unless an explicit binding deadline with mutual conditions is signed in the governing SOW.',
        ],
      },
      {
        id: 'change-requests',
        number: '11',
        heading: 'Change Requests',
        paragraphs: [
          'New features, architecture revisions, or scope expansions requested after SOW approval require written confirmation of schedule and INR fee adjustments via a Change Request before implementation begins.',
        ],
      },
      {
        id: 'billing-and-payments',
        number: '12',
        heading: 'Billing and Payments',
        paragraphs: [
          'Advance allocations (where applicable), milestone invoices, and payment terms are set out transparently inside each written proposal or project agreement. Currently, no automated online card or UPI checkout runs directly on this website.',
        ],
      },
      {
        id: 'taxes-where-applicable',
        number: '13',
        heading: 'Taxes Where Applicable',
        paragraphs: [
          'Applicable statutory taxes (such as GST once applicable or registered under Indian law) and withholding tax rules are disclosed separately on formal invoices according to prevailing law.',
        ],
      },
      {
        id: 'outstanding-payments',
        number: '14',
        heading: 'Outstanding Payments',
        paragraphs: [
          'Where undisputed milestone invoices remain overdue beyond the agreed notice period in the governing contract, Suvra Technologies may pause subsequent non-critical development or handover steps upon written notice until accounts are reconciled.',
        ],
      },
      {
        id: 'deliverable-acceptance',
        number: '15',
        heading: 'Deliverable Acceptance',
        paragraphs: [
          'Delivered milestones are demonstrated in staging or preview environments for client verification against agreed SOW requirements, with consolidated feedback addressed within the agreed review period.',
        ],
      },
      {
        id: 'intellectual-property',
        number: '16',
        heading: 'Website Intellectual Property and Agreed Client Ownership',
        paragraphs: [
          'The Suvra Technologies name, geometric ST brand emblem, website layout, and proprietary showcase graphics belong to Suvra Technologies or its licensors.',
          'For client work, under Indian copyright principles (including Sections 17, 18, and 19 of the Copyright Act, 1957, covering first ownership and the mandatory written, signed mode of assignment), commissioned software ownership does not pass automatically without an explicit written assignment. Ownership of bespoke client deliverables therefore transfers strictly in accordance with the written SOW upon agreed payment settlement.',
        ],
      },
      {
        id: 'source-code-handover',
        number: '17',
        heading: 'Source Code Handover',
        paragraphs: [
          'Upon completion and full settlement of contracted milestone fees—and subject to the handover terms of the governing SOW—clients receive the agreed repository source code, build instructions, and project deliverables.',
        ],
      },
      {
        id: 'reusable-proprietary-frameworks',
        number: '18',
        heading: 'Reusable Proprietary Frameworks',
        paragraphs: [
          'Suvra Technologies retains ownership of pre-existing internal libraries, generic architectural boilerplates, build scripts, and non-client-specific utilities developed independently, granting clients an appropriate non-exclusive license to use any such embedded components within their delivered software as specified in the SOW.',
        ],
      },
      {
        id: 'third-party-and-open-source-licences',
        number: '19',
        heading: 'Third-Party and Open-Source Licences',
        paragraphs: [
          'Software systems incorporate open-source packages and external commercial SDKs governed by their respective open-source or vendor licence terms, which we document transparently where applicable.',
        ],
      },
      {
        id: 'client-supplied-content',
        number: '20',
        heading: 'Client-Supplied Content and Materials',
        paragraphs: [
          'We do not claim unrestricted ownership over information, brand assets, trademarks, text, or data submitted by clients or prospective customers. Clients retain full ownership of their pre-existing materials, granting us permission solely as needed to prepare proposals or build contracted deliverables.',
        ],
      },
      {
        id: 'confidentiality-and-portfolio-permission',
        number: '21',
        heading: 'Mutual Confidentiality and Showcase Permission',
        paragraphs: [
          'Both Suvra Technologies and the client agree to protect confidential technical, commercial, and operational information exchanged during discussions and delivery.',
          'We never assume automatic permission to publish or showcase confidential client names, screenshots, or project case studies; public portfolio disclosure requires explicit written client authorization.',
        ],
      },
      {
        id: 'data-protection',
        number: '22',
        heading: 'Data Protection',
        paragraphs: [
          'Personal data shared via website enquiries or project collaboration is handled in accordance with our Privacy Policy and any project-specific Data Processing Agreement executed between the parties.',
        ],
      },
      {
        id: 'security-responsibilities',
        number: '23',
        heading: 'Shared Security Responsibilities',
        paragraphs: [
          'We engineer applications with secure coding discipline, input validation, and least-privilege controls. Once systems are handed over or hosted on client-controlled cloud accounts, operational security—including credential rotation, timely vendor upgrades, and user access hygiene—remains a shared or client-managed responsibility unless covered by an active maintenance agreement.',
        ],
      },
      {
        id: 'hosting-and-third-party-dependencies',
        number: '24',
        heading: 'Hosting and Third-Party Dependencies',
        paragraphs: [
          'External cloud providers, domain registrars, messaging channels, payment gateways, and third-party APIs operate under their own uptime, pricing, and policy terms. Suvra Technologies is not responsible for independent third-party service outages or vendor fee revisions.',
        ],
      },
      {
        id: 'maintenance-and-support',
        number: '25',
        heading: 'Maintenance and Support',
        paragraphs: [
          'Ongoing updates, dependency patching, uptime checks, and incremental feature work beyond an agreed post-launch defect correction period are governed by a separate written maintenance scope or retainer agreement.',
        ],
      },
      {
        id: 'ai-generated-output-limitations',
        number: '26',
        heading: 'AI-Generated Output Limitations',
        paragraphs: [
          'Artificial intelligence workflows and conversational interfaces produce probabilistic outputs that may occasionally be incomplete or inaccurate. Automated AI outputs must not be treated as legal, medical, financial, or unsupervised final decisions without human review.',
        ],
      },
      {
        id: 'cancellation-and-refunds',
        number: '27',
        heading: 'Cancellation and Milestone-Based Refunds',
        paragraphs: [
          'Project pauses, cancellations, and refund eligibility follow our transparent milestone-based Refund & Cancellation Policy alongside the applicable signed SOW and mandatory statutory consumer rights.',
        ],
      },
      {
        id: 'service-suspension-and-termination',
        number: '28',
        heading: 'Service Suspension and Termination',
        paragraphs: [
          'Either party may terminate an engagement for material breach following reasonable written cure notice, or as permitted under convenience/cancellation terms in the signed contract. Verified work completed up to valid termination notice remains payable according to milestone progress.',
        ],
      },
      {
        id: 'reasonable-liability-provisions',
        number: '29',
        heading: 'Reasonable Liability Provisions',
        paragraphs: [
          'Nothing in these Terms attempts to exclude liability for fraud, willful misconduct, gross negligence, or mandatory consumer rights and statutory remedies that cannot lawfully be excluded under Indian law. Specific commercial liability allocations and indemnity bounds are established mutually inside signed client service contracts.',
        ],
      },
      {
        id: 'force-majeure',
        number: '30',
        heading: 'Force Majeure',
        paragraphs: [
          'Neither party is liable for failure or delay resulting from circumstances beyond reasonable control—such as natural disasters, severe telecom backbone disruptions, war, civil disturbances, or mandatory government orders.',
        ],
      },
      {
        id: 'dispute-resolution-and-governing-law',
        number: '31',
        heading: 'Dispute Resolution and Applicable Governing Law',
        paragraphs: [
          'We commit to resolving commercial disagreements first through good-faith executive consultation, escalation, and optional mediation before formal legal proceedings. These Terms are structured for interpretation under the applicable laws of India, while specific forum or arbitration clauses are set thoughtfully in signed project contracts following legal counsel confirmation.',
        ],
      },
      {
        id: 'policy-amendments-and-contact',
        number: '32',
        heading: 'Amendments and Verified Contact Details',
        paragraphs: [
          'Updates to these website Terms take effect prospectively when formally published with a revised effective date and do not retroactively rewrite existing signed client contracts.',
          `Questions regarding commercial terms may be directed to ${SITE_CONFIG.companyName} at ${SITE_CONFIG.email}, ${SITE_CONFIG.phoneDisplay}, or ${SITE_CONFIG.headquarters}. (For reference: SUVRIXA remains Ravi Ranjan's separate local second-hand book initiative outside Suvra Technologies contracts.)`,
        ],
      },
    ],
  },

  'refund-policy': {
    policyId: 'SUVRA-POL-REFUND',
    slug: 'refund-policy',
    route: '/refund-policy',
    title: 'Refund & Cancellation Policy',
    shortLabel: 'Refund Policy',
    eyebrow: 'Trust Center · Milestone Fairness & Refunds',
    seoTitle: 'Refund & Cancellation Policy — Suvra Technologies',
    seoDescription:
      'Owner-approved milestone-based Refund & Cancellation Policy for Suvra Technologies covering cancellations, undelivered work, duplicate payments, deficient services, and assistance channels.',
    version: '0.2.0-draft',
    commercialApproval: 'milestone_principle_approved_details_pending',
    legalReviewStatus: 'pending_counsel_review',
    publicationStatus: 'draft_preview',
    reviewStatus: 'pending_review',
    reviewStatusLabel: 'Pending Legal Review',
    reviewNoticeTitle: 'Policy Review Notice',
    reviewNoticeBody:
      'The milestone-based refund principle in this policy is approved by company leadership, while detailed operational timelines and formal legal language remain pending counsel review and final confirmation.',
    effectiveDate: null,
    lastSubstantiveUpdate: '2026-11-29',
    isIndexable: false,
    versionHistory: [
      {
        version: '0.1.0-draft',
        date: '2026-11-29',
        summary: 'Initial 18-section milestone-aligned Refund & Cancellation Policy draft.',
      },
      {
        version: '0.2.0-draft',
        date: '2026-11-29',
        summary:
          'Added explicit scenarios for undelivered work, failed transactions, company-side cancellation, deficient services, duplicate deduction prevention, ordinary target timelines (48h / 7d / 7–14d), and full assistance actions.',
      },
    ],
    summary:
      'Sets clear, fair milestone-based rules for project cancellations, undelivered scope, duplicate payments, failed transactions, deficient deliverables, and direct billing assistance in Indian Rupees (INR).',
    actionPanelTitle: 'Refund, Cancellation & Billing Assistance',
    actionPanelIntro:
      'Need help with a cancellation notice, milestone discrepancy, duplicate transfer, failed payment verification, or service complaint? Use an action below to reach our commercial desk directly.',
    actionSecurityWarning:
      'Security Warning: Never share OTPs, UPI PINs, banking passwords, CVV codes, or full payment card numbers via email, WhatsApp, phone, or website forms.',
    actions: [
      {
        id: 'refund-request',
        label: 'Request a Refund Assessment',
        description: 'Submit a milestone discrepancy, undelivered scope, or eligible refund request.',
        subject: 'Refund Assessment Request | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies Commercial Desk,\n\nI would like to request a refund assessment.\n\nClient / Organization Name:\nProject or SOW Reference:\nInvoice / Transaction Reference (if applicable):\nReason for Refund Request:\n\n(Reminder: Do NOT include OTPs, PINs, CVV codes, or full card numbers.)\n',
      },
      {
        id: 'cancellation-request',
        label: 'Request Cancellation or Pause',
        description: 'Formally notify us to cancel or pause an engagement stage.',
        subject: 'Project Cancellation / Pause Request | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies Commercial Desk,\n\nI would like to submit a cancellation or pause request.\n\nClient / Organization Name:\nProject / SOW Reference:\nRequested Action (Pause / Cancel):\nStage / Context:\n',
      },
      {
        id: 'payment-issue',
        label: 'Report Duplicate or Failed Payment',
        description: 'Verify a duplicate transfer, excess payment, or failed transaction reference.',
        subject: 'Payment Verification / Duplicate Issue | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies Commercial Desk,\n\nI need assistance verifying a billing entry or payment transaction.\n\nClient / Organization Name:\nInvoice Reference:\nTransaction Date & INR Amount:\nIssue Summary:\n\n(Reminder: NEVER include OTPs, PINs, CVV codes, or full card numbers.)\n',
      },
      {
        id: 'service-complaint',
        label: 'Submit a Service Complaint',
        description: 'Raise a deliverable deficiency or service quality concern for prompt review.',
        subject: 'Service Quality Complaint | Suvra Technologies',
        bodyTemplate:
          'Hello Suvra Technologies,\n\nI would like to raise a formal service complaint for prompt evaluation.\n\nClient / Organization Name:\nProject / Service Name:\nSummary of Concern:\n',
      },
    ],
    sections: [
      {
        id: 'milestone-principle',
        number: '01',
        heading: 'Milestone-Based Fairness Principle',
        paragraphs: [
          'Suvra Technologies rejects unfair blanket no-refund rules. Because custom software, websites, mobile applications, AI workflows, and consulting engagements allocate dedicated engineering work tailored to your project, cancellations and refunds are assessed transparently by milestone status and verifiable work delivered.',
          'All commercial billing and refund calculations are handled in Indian Rupees (INR / ₹) unless expressly contracted otherwise.',
        ],
      },
      {
        id: 'contract-precedence-and-consumer-rights',
        number: '02',
        heading: 'Written Agreement Precedence and Mandatory Consumer Rights',
        paragraphs: [
          'Where you have signed a written Proposal, Master Service Agreement, or Statement of Work ("SOW"), specific milestone and cancellation clauses in that agreement apply alongside this policy.',
          'Nothing in this policy or any client agreement overrides mandatory statutory protections or remedies available under applicable Indian consumer protection law.',
        ],
      },
      {
        id: 'no-automated-payment-checkout',
        number: '03',
        heading: 'Current Payment Channel Transparency',
        paragraphs: [
          'No online payment gateway or automated card/UPI checkout is active on this public website today. All project invoices and settlements are currently coordinated strictly through documented commercial proposals and verifiable invoice references.',
        ],
      },
      {
        id: 'cancellation-before-work-begins',
        number: '04',
        heading: 'Cancellation Before Work Begins',
        paragraphs: [
          'If a client submits written notice to cancel an approved engagement before discovery workshops, design preparation, repository setup, or engineering work has commenced, we assess refundable amounts fairly according to applicable law and any agreed, verified, non-recoverable third-party expenses already disclosed and incurred.',
        ],
      },
      {
        id: 'cancellation-after-work-begins',
        number: '05',
        heading: 'Cancellation After Work Begins',
        paragraphs: [
          'Once work on a project has started, refund and settlement evaluations account for completed engineering or design outputs, client-accepted milestones, and verifiable contractual commitments documented up to the date written cancellation notice is received.',
          'When calculating settlements, we ensure third-party expenses or milestone work are never deducted twice.',
        ],
      },
      {
        id: 'completed-and-accepted-work',
        number: '06',
        heading: 'Completed and Accepted Work',
        paragraphs: [
          'Milestones that have been delivered as specified and formally accepted by the client are ordinarily not refundable solely because a client subsequently changes internal business priorities or visual preference—while remaining subject to contractual warranties and applicable statutory remedies.',
        ],
      },
      {
        id: 'undelivered-work',
        number: '07',
        heading: 'Undelivered Work',
        paragraphs: [
          'Where advance fees were paid for future project stages or deliverables that have not yet been performed or delivered upon cancellation or scope reduction, appropriate unearned refundable amounts are evaluated and returned transparently.',
        ],
      },
      {
        id: 'duplicate-payment',
        number: '08',
        heading: 'Duplicate Payments and Overpayments',
        paragraphs: [
          'If a verified duplicate invoice settlement or accidental excess transfer occurs, Suvra Technologies verifies the transaction ledger promptly and refunds the confirmed excess INR amount without administrative penalty.',
        ],
      },
      {
        id: 'failed-transactions',
        number: '09',
        heading: 'Failed or Pending Transactions',
        paragraphs: [
          'If a payment appears debited from a client account without confirmed invoice settlement ("failed" or pending reconciliation), we verify bank/channel settlement status before resolving either invoice credit or bank reversal guidance.',
        ],
      },
      {
        id: 'company-side-cancellation',
        number: '10',
        heading: 'Company-Side Cancellation',
        paragraphs: [
          'If Suvra Technologies must discontinue or cancel an uncompleted engagement due to internal factors within our control rather than client breach, we provide appropriate remedies—including refund of unearned advance payments covering undelivered services and orderly handover of completed work where applicable.',
        ],
      },
      {
        id: 'deficient-services',
        number: '11',
        heading: 'Deficient Services and Remediation',
        paragraphs: [
          'If a delivered milestone fails materially to conform to agreed written specifications, clients are encouraged to report the discrepancy promptly. We assess appropriate remedies—prioritizing timely technical correction or replacement first, and evaluating partial or full refund where an agreed specification failure cannot be reasonably cured.',
        ],
      },
      {
        id: 'third-party-purchases',
        number: '12',
        heading: 'Third-Party Infrastructure and Vendor Purchases',
        paragraphs: [
          'Domain registrations, cloud hosting usage, paid fonts/media licenses, commercial API credits, app store accounts, and paid media advertising budgets procured on a client’s behalf are governed by the respective external vendor’s cancellation and refund rules, which we disclose before authorization.',
        ],
      },
      {
        id: 'recurring-services',
        number: '13',
        heading: 'Recurring Services, Maintenance & Retainers',
        paragraphs: [
          'Ongoing website maintenance, SEO, digital marketing, or support retainers follow the billing cycle and notice terms set out in the governing service agreement. Cancellations notified before the next billing period halt future renewals without affecting already delivered cycle work.',
        ],
      },
      {
        id: 'target-assessment-and-settlement-timelines',
        number: '14',
        heading: 'Complaint Acknowledgement and Review Standards',
        paragraphs: [
          'Subject to final executive confirmation and mandatory legal timelines, Suvra Technologies applies transparent service standards:',
        ],
        bullets: [
          'Complaint Acknowledgement: Ordinarily within 48 hours of receiving a written request.',
          'Eligibility Assessment: Ordinarily completed within 7 working days after verifying milestone logs or transaction records.',
          'Approved Refund Processing: Ordinarily initiated within 7 to 14 working days after approval, subject to statutory deadlines and banking/payment channel clearing times.',
        ],
      },
      {
        id: 'how-to-submit-request',
        number: '15',
        heading: 'How to Request Cancellation or a Refund',
        paragraphs: [
          `Send a written request to ${SITE_CONFIG.email} or call ${SITE_CONFIG.phoneDisplay}, stating your organization name, project/invoice reference, and reason for request.`,
          'Important Security Notice: Never email, text, or read aloud OTPs, UPI PINs, internet banking passwords, CVV codes, or full payment card numbers when contacting support.',
        ],
      },
      {
        id: 'statutory-redressal-and-contact',
        number: '16',
        heading: 'Grievance Escalation and Verified Contact',
        paragraphs: [
          `If a billing or service concern remains unresolved after initial commercial desk review, please escalate to ${SITE_CONFIG.founderName} via ${SITE_CONFIG.email} or ${SITE_CONFIG.headquarters}. Statutory consumer complaint mechanisms under Indian law remain unaffected.`,
        ],
      },
    ],
  },

  'cookie-policy': {
    policyId: 'SUVRA-POL-COOKIE',
    slug: 'cookie-policy',
    route: '/cookie-policy',
    title: 'Cookie & Browser Storage Policy',
    shortLabel: 'Cookie Policy',
    eyebrow: 'Trust Center · Browser Storage & Tracker Audit',
    seoTitle: 'Cookie & Browser Storage Policy — Suvra Technologies',
    seoDescription:
      'Accurate disclosure of cookies and browser localStorage at Suvra Technologies: zero tracking cookies today, Light/Dark theme preference only, and browser privacy controls.',
    version: '0.2.0-draft',
    commercialApproval: 'pending_confirmation',
    legalReviewStatus: 'pending_counsel_review',
    publicationStatus: 'draft_preview',
    reviewStatus: 'pending_review',
    reviewStatusLabel: 'Pending Legal Review',
    reviewNoticeTitle: 'Policy Review Notice',
    reviewNoticeBody:
      'This Cookie & Browser Storage Policy accurately reflects our current website storage implementation while awaiting formal legal review prior to commercial publication.',
    effectiveDate: null,
    lastSubstantiveUpdate: '2026-11-29',
    isIndexable: false,
    versionHistory: [
      {
        version: '0.1.0-draft',
        date: '2026-11-29',
        summary: 'Initial 12-section browser storage policy draft.',
      },
      {
        version: '0.2.0-draft',
        date: '2026-11-29',
        summary:
          'Aligned cleanly with Section 10 audit covering necessary functionality, localStorage distinction, session behavior, external links, browser controls, and pre-tracking consent gating.',
      },
    ],
    summary:
      'Clearly distinguishes HTTP cookies from browser localStorage, confirms zero advertising or analytics trackers today, and explains how Light/Dark theme preferences and session inputs behave.',
    sections: [
      {
        id: 'necessary-website-functionality',
        number: '01',
        heading: 'Necessary Website Functionality',
        paragraphs: [
          'Suvra Technologies designs its corporate website with strict storage restraint. We only store lightweight client-side interface state strictly needed for core visual usability—never background advertising profiles.',
        ],
      },
      {
        id: 'light-and-dark-theme-preferences',
        number: '02',
        heading: 'Light and Dark Theme Preferences',
        paragraphs: [
          'Visitors can switch freely between Light Mode and Dark Mode using the theme toggle in the header or on this page. Remembering your selected visual theme prevents distracting color flashes when moving between pages.',
        ],
      },
      {
        id: 'actual-localstorage-usage',
        number: '03',
        heading: 'Actual Browser localStorage Usage (Not a Cookie)',
        paragraphs: [
          'Browser localStorage is local web storage kept inside your own browser rather than an HTTP cookie transmitted automatically to web servers on every request. We do not describe localStorage as a cookie.',
          'Our website currently writes only one key to localStorage:',
        ],
        bullets: [
          'Storage Key: "suvra-theme" (localStorage, never an HTTP cookie).',
          'Permitted Values: "light" or "dark".',
          'Purpose: Remembers your chosen visual color theme solely on your device.',
        ],
      },
      {
        id: 'session-behavior',
        number: '04',
        heading: 'Session Behavior',
        paragraphs: [
          'This site sets zero session tracking cookies and saves zero data in browser session storage. Entries typed into our Contact quick wizard, Start a Project scoping steps, or the FAQ Assistant stay temporarily in active page memory and vanish automatically when you refresh or close the tab.',
        ],
      },
      {
        id: 'zero-analytics-or-advertising-cookies',
        number: '05',
        heading: 'No Advertising or Analytics Tracking Today',
        paragraphs: [
          'We do not load Google Analytics, Meta tracking pixels, behavioral advertising cookies, or session-replay scripts on this website.',
        ],
      },
      {
        id: 'existing-third-party-links',
        number: '06',
        heading: 'Existing Third-Party Links',
        paragraphs: [
          'Our website includes external links to official Founder LinkedIn pages and WhatsApp communication endpoints. Selecting an external link opens a third-party platform governed by that platform’s own cookie and privacy notices.',
        ],
      },
      {
        id: 'browser-privacy-controls',
        number: '07',
        heading: 'Browser Privacy Controls',
        paragraphs: [
          'You can inspect, block, or clear localStorage keys (including "suvra-theme") and cookies at any time through your browser’s privacy and site-data settings, or adjust your theme preference directly using the interactive control below.',
        ],
      },
      {
        id: 'non-essential-cookies-and-consent-withdrawal',
        number: '08',
        heading: 'Future Non-Essential Cookies and Consent Withdrawal',
        paragraphs: [
          'If optional privacy-conscious analytics, bot-verification security tokens, or any non-essential cookies are ever evaluated in the future, we will update this policy and implement appropriate prior consent and consent-withdrawal controls before enabling any non-essential tracking.',
        ],
      },
      {
        id: 'policy-changes-and-contact',
        number: '09',
        heading: 'Policy Changes and Contact',
        paragraphs: [
          `Updates to browser storage or cookie practices will be published here prior to activation. Questions can be directed to ${SITE_CONFIG.email} or ${SITE_CONFIG.phoneDisplay}.`,
        ],
      },
    ],
  },
};

export const LEGAL_POLICY_LIST: LegalPolicyDocument[] = [
  LEGAL_POLICIES['privacy-policy'],
  LEGAL_POLICIES['terms-and-conditions'],
  LEGAL_POLICIES['refund-policy'],
  LEGAL_POLICIES['cookie-policy'],
];

export function isPolicyPublished(policy: LegalPolicyDocument): boolean {
  return (
    policy.isIndexable &&
    policy.publicationStatus === 'published' &&
    (policy.reviewStatus === 'approved' || policy.reviewStatus === 'published')
  );
}

export function getLegalPolicyBySlug(slug: LegalPolicySlug): LegalPolicyDocument {
  return LEGAL_POLICIES[slug];
}

export function getIndexableLegalPolicies(): LegalPolicyDocument[] {
  return LEGAL_POLICY_LIST.filter(isPolicyPublished);
}
