--
-- PostgreSQL database dump
--

\restrict nARBmU5hGPhEx34OU1A1xo7guVZ5wfAyQEsUlicRigOtrd4hwVxypH1ttnDwi9z

-- Dumped from database version 18.7 (Debian 18.7-1.pgdg13+5)
-- Dumped by pg_dump version 18.7 (Debian 18.7-1.pgdg13+5)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: vector; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;


--
-- Name: EXTENSION vector; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION vector IS 'vector data type and ivfflat and hnsw access methods';


--
-- Name: ActorKind; Type: TYPE; Schema: public; Owner: smarthome
--

CREATE TYPE public."ActorKind" AS ENUM (
    'USER',
    'AGENT',
    'SYSTEM'
);


ALTER TYPE public."ActorKind" OWNER TO smarthome;

--
-- Name: ExtractionSource; Type: TYPE; Schema: public; Owner: smarthome
--

CREATE TYPE public."ExtractionSource" AS ENUM (
    'UPLOAD',
    'URL',
    'TRANSCRIPT'
);


ALTER TYPE public."ExtractionSource" OWNER TO smarthome;

--
-- Name: ExtractionStatus; Type: TYPE; Schema: public; Owner: smarthome
--

CREATE TYPE public."ExtractionStatus" AS ENUM (
    'PENDING',
    'EXTRACTING',
    'REVIEWING',
    'CONFIRMED',
    'REJECTED',
    'FAILED'
);


ALTER TYPE public."ExtractionStatus" OWNER TO smarthome;

--
-- Name: Plan; Type: TYPE; Schema: public; Owner: smarthome
--

CREATE TYPE public."Plan" AS ENUM (
    'BASIC',
    'STANDARD',
    'ENTERPRISE'
);


ALTER TYPE public."Plan" OWNER TO smarthome;

--
-- Name: RoleScope; Type: TYPE; Schema: public; Owner: smarthome
--

CREATE TYPE public."RoleScope" AS ENUM (
    'PLATFORM',
    'TENANT'
);


ALTER TYPE public."RoleScope" OWNER TO smarthome;

--
-- Name: SnapshotTrigger; Type: TYPE; Schema: public; Owner: smarthome
--

CREATE TYPE public."SnapshotTrigger" AS ENUM (
    'MANUAL',
    'AUTO'
);


ALTER TYPE public."SnapshotTrigger" OWNER TO smarthome;

--
-- Name: Status; Type: TYPE; Schema: public; Owner: smarthome
--

CREATE TYPE public."Status" AS ENUM (
    'ACTIVE',
    'DISABLED'
);


ALTER TYPE public."Status" OWNER TO smarthome;

--
-- Name: TokenReason; Type: TYPE; Schema: public; Owner: smarthome
--

CREATE TYPE public."TokenReason" AS ENUM (
    'GRANT',
    'CONSUME',
    'RECHARGE',
    'REFUND'
);


ALTER TYPE public."TokenReason" OWNER TO smarthome;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: ApiKey; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ApiKey" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text NOT NULL,
    name text NOT NULL,
    prefix text NOT NULL,
    "revokedAt" timestamp(3) without time zone,
    "lastUsedAt" timestamp(3) without time zone,
    "expiresAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "auditLogId" text
);


ALTER TABLE public."ApiKey" OWNER TO smarthome;

--
-- Name: AuditLog; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."AuditLog" (
    id text NOT NULL,
    "tenantId" text,
    "actorId" text,
    action text NOT NULL,
    target text,
    ip text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "actorKind" public."ActorKind" DEFAULT 'USER'::public."ActorKind" NOT NULL,
    "durationMs" integer,
    method text,
    ok boolean DEFAULT true NOT NULL,
    path text,
    "payloadDigest" text,
    "requestId" text,
    "snapshotId" text,
    "statusCode" integer
);


ALTER TABLE public."AuditLog" OWNER TO smarthome;

--
-- Name: BenchmarkAccount; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."BenchmarkAccount" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    platform text NOT NULL,
    "accountName" text NOT NULL,
    "homeUrl" text NOT NULL,
    tags text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."BenchmarkAccount" OWNER TO smarthome;

--
-- Name: BenchmarkContent; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."BenchmarkContent" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "accountId" text NOT NULL,
    "accountName" text DEFAULT ''::text NOT NULL,
    platform text DEFAULT ''::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    "sourceUrl" text DEFAULT ''::text NOT NULL,
    "publishedAt" timestamp(3) without time zone,
    stats text DEFAULT '{}'::text NOT NULL,
    "hotScore" double precision DEFAULT 0 NOT NULL,
    topics text DEFAULT ''::text NOT NULL,
    "coverUrl" text DEFAULT ''::text NOT NULL,
    "batchId" text DEFAULT ''::text NOT NULL,
    "collectedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "durationSec" integer
);


ALTER TABLE public."BenchmarkContent" OWNER TO smarthome;

--
-- Name: BenchmarkInsight; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."BenchmarkInsight" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "accountId" text NOT NULL,
    "accountName" text DEFAULT ''::text NOT NULL,
    analysis text DEFAULT '{}'::text NOT NULL,
    gaps text DEFAULT '[]'::text NOT NULL,
    summary text DEFAULT ''::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    "sampleSize" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."BenchmarkInsight" OWNER TO smarthome;

--
-- Name: CategoryDef; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."CategoryDef" (
    id text NOT NULL,
    "tenantId" text,
    key text NOT NULL,
    label text NOT NULL,
    color text DEFAULT '#888888'::text NOT NULL,
    icon text DEFAULT 'radar'::text NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL
);


ALTER TABLE public."CategoryDef" OWNER TO smarthome;

--
-- Name: ChangeSnapshot; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ChangeSnapshot" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "actorId" text,
    label text NOT NULL,
    trigger public."SnapshotTrigger" DEFAULT 'MANUAL'::public."SnapshotTrigger" NOT NULL,
    data jsonb NOT NULL,
    counts jsonb NOT NULL,
    "sizeBytes" integer DEFAULT 0 NOT NULL,
    "restoredAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "auditLogId" text
);


ALTER TABLE public."ChangeSnapshot" OWNER TO smarthome;

--
-- Name: CustomAgent; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."CustomAgent" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    "systemPrompt" text DEFAULT ''::text NOT NULL,
    "avatarColor" text DEFAULT '#5B5BF0'::text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."CustomAgent" OWNER TO smarthome;

--
-- Name: Customer; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."Customer" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    name text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    wechat text DEFAULT ''::text NOT NULL,
    city text DEFAULT ''::text NOT NULL,
    community text DEFAULT ''::text NOT NULL,
    address text DEFAULT ''::text NOT NULL,
    area text DEFAULT ''::text NOT NULL,
    "houseType" text DEFAULT ''::text NOT NULL,
    source text DEFAULT ''::text NOT NULL,
    "sourceNote" text DEFAULT ''::text NOT NULL,
    "intentLevel" text DEFAULT ''::text NOT NULL,
    "renovationStage" text DEFAULT ''::text NOT NULL,
    needs text DEFAULT ''::text NOT NULL,
    remark text DEFAULT ''::text NOT NULL,
    "profileDetails" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "systemRequirements" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "customerBudget" jsonb DEFAULT '{}'::jsonb NOT NULL,
    revision integer DEFAULT 0 NOT NULL,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."Customer" OWNER TO smarthome;

--
-- Name: CustomerHouse; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."CustomerHouse" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "customerId" text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    community text DEFAULT ''::text NOT NULL,
    address text DEFAULT ''::text NOT NULL,
    area text DEFAULT ''::text NOT NULL,
    "houseType" text DEFAULT ''::text NOT NULL,
    layout jsonb DEFAULT '{}'::jsonb NOT NULL,
    "floorplanAssetId" text,
    remark text DEFAULT ''::text NOT NULL,
    revision integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    longitude double precision,
    latitude double precision,
    "locationSource" text,
    "locationUpdatedAt" timestamp(3) without time zone
);


ALTER TABLE public."CustomerHouse" OWNER TO smarthome;

--
-- Name: ExtractedDocument; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ExtractedDocument" (
    id text NOT NULL,
    "jobId" text NOT NULL,
    "tenantId" text NOT NULL,
    "docType" text DEFAULT 'generic'::text NOT NULL,
    title text NOT NULL,
    content text NOT NULL,
    confirmed boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."ExtractedDocument" OWNER TO smarthome;

--
-- Name: ExtractedField; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ExtractedField" (
    id text NOT NULL,
    "documentId" text NOT NULL,
    key text NOT NULL,
    label text NOT NULL,
    value text NOT NULL,
    required boolean DEFAULT false NOT NULL,
    confidence integer DEFAULT 100 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public."ExtractedField" OWNER TO smarthome;

--
-- Name: ExtractionDeficiency; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ExtractionDeficiency" (
    id text NOT NULL,
    "jobId" text NOT NULL,
    "fieldKey" text NOT NULL,
    label text NOT NULL,
    reason text NOT NULL,
    resolved boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public."ExtractionDeficiency" OWNER TO smarthome;

--
-- Name: ExtractionJob; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ExtractionJob" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "createdById" text,
    source public."ExtractionSource" NOT NULL,
    "sourceRef" text NOT NULL,
    status public."ExtractionStatus" DEFAULT 'PENDING'::public."ExtractionStatus" NOT NULL,
    score integer,
    error text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."ExtractionJob" OWNER TO smarthome;

--
-- Name: FeedbackTicket; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."FeedbackTicket" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text NOT NULL,
    category text NOT NULL,
    title text NOT NULL,
    detail text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    reply text DEFAULT ''::text NOT NULL,
    "repliedBy" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."FeedbackTicket" OWNER TO smarthome;

--
-- Name: FloorplanLayout; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."FloorplanLayout" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text,
    title text NOT NULL,
    "mediaAssetId" text NOT NULL,
    points jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "projectId" text
);


ALTER TABLE public."FloorplanLayout" OWNER TO smarthome;

--
-- Name: GenerationJob; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."GenerationJob" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text NOT NULL,
    kind text DEFAULT 'image'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "resultUrl" text,
    error text,
    params jsonb DEFAULT '{}'::jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."GenerationJob" OWNER TO smarthome;

--
-- Name: IdempotencyRecord; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."IdempotencyRecord" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    key text NOT NULL,
    kind text NOT NULL,
    result jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public."IdempotencyRecord" OWNER TO smarthome;

--
-- Name: ImageConversation; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ImageConversation" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text NOT NULL,
    title text DEFAULT '新对话'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."ImageConversation" OWNER TO smarthome;

--
-- Name: ImageTurn; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ImageTurn" (
    id text NOT NULL,
    "conversationId" text NOT NULL,
    "tenantId" text NOT NULL,
    "parentId" text,
    prompt text NOT NULL,
    kind text DEFAULT 'assistant'::text NOT NULL,
    status text DEFAULT 'ready'::text NOT NULL,
    error text,
    variants jsonb DEFAULT '[]'::jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public."ImageTurn" OWNER TO smarthome;

--
-- Name: KnowledgeDoc; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."KnowledgeDoc" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    title text NOT NULL,
    "fileName" text DEFAULT ''::text NOT NULL,
    "fileType" text DEFAULT ''::text NOT NULL,
    content text NOT NULL,
    chars integer DEFAULT 0 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "sourceType" text DEFAULT 'file'::text NOT NULL,
    "sourceUrl" text DEFAULT ''::text NOT NULL
);


ALTER TABLE public."KnowledgeDoc" OWNER TO smarthome;

--
-- Name: LightingScene; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."LightingScene" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text NOT NULL,
    title text NOT NULL,
    "sourceAssetId" text,
    ratio text DEFAULT '16:9'::text NOT NULL,
    fixtures jsonb NOT NULL,
    timeline jsonb NOT NULL,
    "videoAssetId" text,
    status text DEFAULT 'draft'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."LightingScene" OWNER TO smarthome;

--
-- Name: MediaAsset; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."MediaAsset" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text,
    kind text NOT NULL,
    title text NOT NULL,
    prompt text DEFAULT ''::text NOT NULL,
    "filePath" text DEFAULT ''::text NOT NULL,
    "mimeType" text DEFAULT ''::text NOT NULL,
    "sizeBytes" integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'ready'::text NOT NULL,
    error text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "clientRequestId" text,
    "deletedAt" timestamp(3) without time zone
);


ALTER TABLE public."MediaAsset" OWNER TO smarthome;

--
-- Name: Membership; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."Membership" (
    id text NOT NULL,
    "userId" text NOT NULL,
    "tenantId" text NOT NULL,
    "roleId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public."Membership" OWNER TO smarthome;

--
-- Name: ModelProfile; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ModelProfile" (
    id text NOT NULL,
    name text NOT NULL,
    scopes jsonb NOT NULL,
    active boolean DEFAULT false NOT NULL,
    updated text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "tenantId" text
);


ALTER TABLE public."ModelProfile" OWNER TO smarthome;

--
-- Name: ModelSetting; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ModelSetting" (
    id text NOT NULL,
    scope text NOT NULL,
    config jsonb NOT NULL,
    updated text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."ModelSetting" OWNER TO smarthome;

--
-- Name: OrderNote; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."OrderNote" (
    id text NOT NULL,
    "orderId" text NOT NULL,
    "userId" text,
    content text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public."OrderNote" OWNER TO smarthome;

--
-- Name: OrderRequest; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."OrderRequest" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text,
    customer text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    community text DEFAULT ''::text NOT NULL,
    area text DEFAULT ''::text NOT NULL,
    layout text DEFAULT ''::text NOT NULL,
    needs text DEFAULT ''::text NOT NULL,
    "rawInput" text DEFAULT ''::text NOT NULL,
    budget text DEFAULT ''::text NOT NULL,
    ecosystem text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'new'::text NOT NULL,
    "planId" text,
    "lostReason" text DEFAULT ''::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "renoStage" text DEFAULT 'undecided'::text NOT NULL,
    "moveInDate" text DEFAULT ''::text NOT NULL,
    city text DEFAULT ''::text NOT NULL,
    district text DEFAULT ''::text NOT NULL,
    address text DEFAULT ''::text NOT NULL,
    store text DEFAULT ''::text NOT NULL,
    residents text DEFAULT ''::text NOT NULL,
    priority1 text DEFAULT ''::text NOT NULL,
    priority2 text DEFAULT ''::text NOT NULL,
    priority3 text DEFAULT ''::text NOT NULL,
    exclusions text DEFAULT ''::text NOT NULL,
    habits text DEFAULT ''::text NOT NULL,
    "nightHabits" text DEFAULT ''::text NOT NULL,
    "devicePrefs" text DEFAULT ''::text NOT NULL,
    scenes jsonb DEFAULT '[]'::jsonb NOT NULL,
    systems jsonb DEFAULT '{}'::jsonb NOT NULL,
    "budgetMin" integer DEFAULT 0 NOT NULL,
    "budgetMax" integer DEFAULT 0 NOT NULL,
    "budgetScope" text DEFAULT ''::text NOT NULL,
    "journeyStage" text DEFAULT 'intake'::text NOT NULL,
    "journeyHistory" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "coachAdvice" text DEFAULT ''::text NOT NULL,
    "coachAdviceAt" timestamp(3) without time zone,
    "customerId" text
);


ALTER TABLE public."OrderRequest" OWNER TO smarthome;

--
-- Name: Permission; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."Permission" (
    id text NOT NULL,
    action text NOT NULL,
    description text
);


ALTER TABLE public."Permission" OWNER TO smarthome;

--
-- Name: PlanPageImage; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."PlanPageImage" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "pageType" text NOT NULL,
    "mediaAssetId" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."PlanPageImage" OWNER TO smarthome;

--
-- Name: PlanProject; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."PlanProject" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text,
    title text NOT NULL,
    customer text DEFAULT ''::text NOT NULL,
    area text DEFAULT ''::text NOT NULL,
    budget text DEFAULT ''::text NOT NULL,
    ecosystem text DEFAULT ''::text NOT NULL,
    store text DEFAULT ''::text NOT NULL,
    highlights text DEFAULT ''::text NOT NULL,
    style text DEFAULT 'A'::text NOT NULL,
    edition text DEFAULT 'standard'::text NOT NULL,
    pages jsonb NOT NULL,
    "versionNo" integer DEFAULT 0 NOT NULL,
    "shareToken" text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "keySpaces" text DEFAULT ''::text NOT NULL,
    needs text DEFAULT ''::text NOT NULL,
    "pageCount" integer DEFAULT 9 NOT NULL,
    "floorplanAssetId" text,
    "layoutPoints" jsonb,
    "renderedFloorplanAssetId" text,
    "clientRequestId" text,
    "reviewedRevision" integer,
    "budgetItems" text DEFAULT ''::text NOT NULL,
    "budgetSource" text DEFAULT ''::text NOT NULL,
    "excludedItems" text DEFAULT ''::text NOT NULL,
    "existingDevices" text DEFAULT ''::text NOT NULL,
    "priorityNeeds" text DEFAULT ''::text NOT NULL,
    "renovationStage" text DEFAULT ''::text NOT NULL,
    "serviceContact" text DEFAULT ''::text NOT NULL,
    "serviceEvidence" text DEFAULT ''::text NOT NULL,
    "serviceScope" text DEFAULT ''::text NOT NULL,
    "extraFloorplanAssetIds" text[] DEFAULT ARRAY[]::text[],
    "floorplanFloors" text[] DEFAULT ARRAY[]::text[],
    "renderAssetIds" text[] DEFAULT ARRAY[]::text[],
    "renderAssetMeta" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "videoAssetIds" text[] DEFAULT ARRAY[]::text[],
    "videoTitles" text[] DEFAULT ARRAY[]::text[],
    "floorplanTemplate" text DEFAULT 'annotated'::text NOT NULL,
    "markerTemplate" text DEFAULT 'numbered'::text NOT NULL,
    "budgetSplit" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "interactiveDemo" jsonb,
    "projectId" text
);


ALTER TABLE public."PlanProject" OWNER TO smarthome;

--
-- Name: Product; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."Product" (
    id text NOT NULL,
    name text NOT NULL,
    category text NOT NULL,
    "priceMin" integer DEFAULT 0 NOT NULL,
    "priceMax" integer DEFAULT 0 NOT NULL,
    "perRoom" text DEFAULT ''::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL,
    brand text DEFAULT ''::text NOT NULL,
    "imageUrl" text DEFAULT ''::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    "tenantId" text,
    unit text DEFAULT '台'::text NOT NULL,
    sku text DEFAULT ''::text NOT NULL,
    barcode text DEFAULT ''::text NOT NULL,
    "snRule" text DEFAULT ''::text NOT NULL,
    spec text DEFAULT ''::text NOT NULL,
    warranty integer DEFAULT 12 NOT NULL,
    "priceRetail" integer DEFAULT 0 NOT NULL,
    "priceDealer" integer DEFAULT 0 NOT NULL,
    "priceProject" integer DEFAULT 0 NOT NULL,
    "rebateL1" integer DEFAULT 0 NOT NULL,
    "rebateL2" integer DEFAULT 0 NOT NULL,
    "rebateDesigner" integer DEFAULT 0 NOT NULL,
    "iconKey" text DEFAULT ''::text NOT NULL,
    "pricingMode" text DEFAULT 'per_unit'::text NOT NULL
);


ALTER TABLE public."Product" OWNER TO smarthome;

--
-- Name: Project; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."Project" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "customerId" text NOT NULL,
    "customerHouseId" text,
    "orderId" text,
    name text DEFAULT ''::text NOT NULL,
    "nextAction" text DEFAULT ''::text NOT NULL,
    "nextDate" timestamp(3) without time zone,
    "deliveryOwner" text DEFAULT ''::text NOT NULL,
    remark text DEFAULT ''::text NOT NULL,
    revision integer DEFAULT 0 NOT NULL,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    type text DEFAULT ''::text NOT NULL
);


ALTER TABLE public."Project" OWNER TO smarthome;

--
-- Name: ProjectAcceptance; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ProjectAcceptance" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "projectId" text NOT NULL,
    inspector text NOT NULL,
    "acceptedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    result text NOT NULL,
    issues text DEFAULT ''::text NOT NULL,
    "basisHash" text DEFAULT ''::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."ProjectAcceptance" OWNER TO smarthome;

--
-- Name: ProjectAftersaleTicket; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ProjectAftersaleTicket" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "projectId" text NOT NULL,
    type text NOT NULL,
    priority text DEFAULT 'normal'::text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    records jsonb DEFAULT '[]'::jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."ProjectAftersaleTicket" OWNER TO smarthome;

--
-- Name: ProjectCoordinationPoint; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ProjectCoordinationPoint" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "projectId" text NOT NULL,
    name text NOT NULL,
    area text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "photoAssetId" text,
    note text DEFAULT ''::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."ProjectCoordinationPoint" OWNER TO smarthome;

--
-- Name: ProjectExecutionTask; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ProjectExecutionTask" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "projectId" text NOT NULL,
    title text NOT NULL,
    kind text NOT NULL,
    owner text DEFAULT ''::text NOT NULL,
    "plannedAt" timestamp(3) without time zone,
    "completedAt" timestamp(3) without time zone,
    status text DEFAULT 'pending'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."ProjectExecutionTask" OWNER TO smarthome;

--
-- Name: ProjectPurchaseLine; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ProjectPurchaseLine" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "projectId" text NOT NULL,
    name text NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    "unitPriceCents" integer DEFAULT 0 NOT NULL,
    supplier text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


ALTER TABLE public."ProjectPurchaseLine" OWNER TO smarthome;

--
-- Name: Quote; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."Quote" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "quoteNo" text NOT NULL,
    "orderId" text,
    title text DEFAULT ''::text NOT NULL,
    "customerName" text DEFAULT ''::text NOT NULL,
    "customerPhone" text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    "priceMode" text DEFAULT 'retail'::text NOT NULL,
    currency text DEFAULT 'CNY'::text NOT NULL,
    revision integer DEFAULT 0 NOT NULL,
    "deviceSubtotalCents" integer DEFAULT 0 NOT NULL,
    "feeTotalCents" integer DEFAULT 0 NOT NULL,
    "grandTotalCents" integer DEFAULT 0 NOT NULL,
    "costTotalCents" integer DEFAULT 0 NOT NULL,
    "profitCents" integer DEFAULT 0 NOT NULL,
    "rebateL1Cents" integer DEFAULT 0 NOT NULL,
    "rebateL2Cents" integer DEFAULT 0 NOT NULL,
    "rebateDesignerCents" integer DEFAULT 0 NOT NULL,
    "deviceCount" integer DEFAULT 0 NOT NULL,
    "planImageAssetId" text,
    "planLabels" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "roomOrder" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "createdById" text,
    "updatedById" text,
    "issuedAt" timestamp(3) without time zone,
    "acceptedAt" timestamp(3) without time zone,
    "rejectedAt" timestamp(3) without time zone,
    "voidAt" timestamp(3) without time zone,
    "voidReason" text DEFAULT ''::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "projectId" text
);


ALTER TABLE public."Quote" OWNER TO smarthome;

--
-- Name: QuoteFee; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."QuoteFee" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "quoteId" text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    mode text DEFAULT 'fixed'::text NOT NULL,
    "fixedAmountCents" integer DEFAULT 0 NOT NULL,
    "rateBp" integer DEFAULT 0 NOT NULL,
    "amountCents" integer DEFAULT 0 NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL
);


ALTER TABLE public."QuoteFee" OWNER TO smarthome;

--
-- Name: QuoteItem; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."QuoteItem" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "quoteId" text NOT NULL,
    "productId" text,
    name text DEFAULT ''::text NOT NULL,
    sku text DEFAULT ''::text NOT NULL,
    barcode text DEFAULT ''::text NOT NULL,
    "snRule" text DEFAULT ''::text NOT NULL,
    spec text DEFAULT ''::text NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    unit text DEFAULT '台'::text NOT NULL,
    warranty integer DEFAULT 12 NOT NULL,
    "pricingMode" text DEFAULT 'per_unit'::text NOT NULL,
    qty integer DEFAULT 1 NOT NULL,
    "listUnitPriceCents" integer DEFAULT 0 NOT NULL,
    "unitPriceCents" integer DEFAULT 0 NOT NULL,
    "priceOverridden" boolean DEFAULT false NOT NULL,
    "costUnitPriceCents" integer DEFAULT 0 NOT NULL,
    "rebateL1Bp" integer DEFAULT 0 NOT NULL,
    "rebateL2Bp" integer DEFAULT 0 NOT NULL,
    "rebateDesignerBp" integer DEFAULT 0 NOT NULL,
    "subtotalCents" integer DEFAULT 0 NOT NULL,
    "costSubtotalCents" integer DEFAULT 0 NOT NULL,
    room text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    "sortOrder" integer DEFAULT 0 NOT NULL
);


ALTER TABLE public."QuoteItem" OWNER TO smarthome;

--
-- Name: QuoteVersion; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."QuoteVersion" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "quoteId" text NOT NULL,
    revision integer NOT NULL,
    "priceMode" text DEFAULT 'retail'::text NOT NULL,
    currency text DEFAULT 'CNY'::text NOT NULL,
    snapshot jsonb NOT NULL,
    "grandTotalCents" integer DEFAULT 0 NOT NULL,
    "shareToken" text,
    "sharedAt" timestamp(3) without time zone,
    "createdById" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "shareExpiresAt" timestamp(3) without time zone,
    "revokedShareToken" text,
    "firstViewedAt" timestamp(3) without time zone,
    "confirmationStatus" text DEFAULT 'pending'::text NOT NULL,
    "confirmedAt" timestamp(3) without time zone,
    "customerNote" text DEFAULT ''::text NOT NULL
);


ALTER TABLE public."QuoteVersion" OWNER TO smarthome;

--
-- Name: ReviewConfirmation; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."ReviewConfirmation" (
    id text NOT NULL,
    "jobId" text NOT NULL,
    "userId" text,
    payload jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public."ReviewConfirmation" OWNER TO smarthome;

--
-- Name: Role; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."Role" (
    id text NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    scope public."RoleScope" NOT NULL,
    "isSystem" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    description text,
    "tenantId" text
);


ALTER TABLE public."Role" OWNER TO smarthome;

--
-- Name: RolePermission; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."RolePermission" (
    "roleId" text NOT NULL,
    "permissionId" text NOT NULL
);


ALTER TABLE public."RolePermission" OWNER TO smarthome;

--
-- Name: Tenant; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."Tenant" (
    id text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    plan public."Plan" DEFAULT 'BASIC'::public."Plan" NOT NULL,
    status public."Status" DEFAULT 'ACTIVE'::public."Status" NOT NULL,
    "tokenBalance" integer DEFAULT 80000 NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "installRate" integer DEFAULT 20 NOT NULL
);


ALTER TABLE public."Tenant" OWNER TO smarthome;

--
-- Name: TokenLedger; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."TokenLedger" (
    id text NOT NULL,
    "tenantId" text NOT NULL,
    "userId" text,
    delta integer NOT NULL,
    reason public."TokenReason" NOT NULL,
    meta jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public."TokenLedger" OWNER TO smarthome;

--
-- Name: User; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public."User" (
    id text NOT NULL,
    phone text NOT NULL,
    "passwordHash" text NOT NULL,
    "displayName" text NOT NULL,
    status public."Status" DEFAULT 'ACTIVE'::public."Status" NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL,
    "avatarColor" text,
    "tokenVersion" integer DEFAULT 0 NOT NULL,
    "isServiceAccount" boolean DEFAULT false NOT NULL,
    "avatarUrl" text DEFAULT ''::text NOT NULL
);


ALTER TABLE public."User" OWNER TO smarthome;

--
-- Name: _prisma_migrations; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public._prisma_migrations (
    id character varying(36) NOT NULL,
    checksum character varying(64) NOT NULL,
    finished_at timestamp with time zone,
    migration_name character varying(255) NOT NULL,
    logs text,
    rolled_back_at timestamp with time zone,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_steps_count integer DEFAULT 0 NOT NULL
);


ALTER TABLE public._prisma_migrations OWNER TO smarthome;

--
-- Name: manual_probe; Type: TABLE; Schema: public; Owner: smarthome
--

CREATE TABLE public.manual_probe (
    id integer NOT NULL,
    note text
);


ALTER TABLE public.manual_probe OWNER TO smarthome;

--
-- Name: ApiKey ApiKey_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ApiKey"
    ADD CONSTRAINT "ApiKey_pkey" PRIMARY KEY (id);


--
-- Name: AuditLog AuditLog_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."AuditLog"
    ADD CONSTRAINT "AuditLog_pkey" PRIMARY KEY (id);


--
-- Name: BenchmarkAccount BenchmarkAccount_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."BenchmarkAccount"
    ADD CONSTRAINT "BenchmarkAccount_pkey" PRIMARY KEY (id);


--
-- Name: BenchmarkContent BenchmarkContent_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."BenchmarkContent"
    ADD CONSTRAINT "BenchmarkContent_pkey" PRIMARY KEY (id);


--
-- Name: BenchmarkInsight BenchmarkInsight_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."BenchmarkInsight"
    ADD CONSTRAINT "BenchmarkInsight_pkey" PRIMARY KEY (id);


--
-- Name: CategoryDef CategoryDef_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."CategoryDef"
    ADD CONSTRAINT "CategoryDef_pkey" PRIMARY KEY (id);


--
-- Name: ChangeSnapshot ChangeSnapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ChangeSnapshot"
    ADD CONSTRAINT "ChangeSnapshot_pkey" PRIMARY KEY (id);


--
-- Name: CustomAgent CustomAgent_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."CustomAgent"
    ADD CONSTRAINT "CustomAgent_pkey" PRIMARY KEY (id);


--
-- Name: CustomerHouse CustomerHouse_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."CustomerHouse"
    ADD CONSTRAINT "CustomerHouse_pkey" PRIMARY KEY (id);


--
-- Name: Customer Customer_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Customer"
    ADD CONSTRAINT "Customer_pkey" PRIMARY KEY (id);


--
-- Name: ExtractedDocument ExtractedDocument_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ExtractedDocument"
    ADD CONSTRAINT "ExtractedDocument_pkey" PRIMARY KEY (id);


--
-- Name: ExtractedField ExtractedField_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ExtractedField"
    ADD CONSTRAINT "ExtractedField_pkey" PRIMARY KEY (id);


--
-- Name: ExtractionDeficiency ExtractionDeficiency_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ExtractionDeficiency"
    ADD CONSTRAINT "ExtractionDeficiency_pkey" PRIMARY KEY (id);


--
-- Name: ExtractionJob ExtractionJob_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ExtractionJob"
    ADD CONSTRAINT "ExtractionJob_pkey" PRIMARY KEY (id);


--
-- Name: FeedbackTicket FeedbackTicket_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."FeedbackTicket"
    ADD CONSTRAINT "FeedbackTicket_pkey" PRIMARY KEY (id);


--
-- Name: FloorplanLayout FloorplanLayout_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."FloorplanLayout"
    ADD CONSTRAINT "FloorplanLayout_pkey" PRIMARY KEY (id);


--
-- Name: GenerationJob GenerationJob_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."GenerationJob"
    ADD CONSTRAINT "GenerationJob_pkey" PRIMARY KEY (id);


--
-- Name: IdempotencyRecord IdempotencyRecord_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."IdempotencyRecord"
    ADD CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY (id);


--
-- Name: ImageConversation ImageConversation_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ImageConversation"
    ADD CONSTRAINT "ImageConversation_pkey" PRIMARY KEY (id);


--
-- Name: ImageTurn ImageTurn_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ImageTurn"
    ADD CONSTRAINT "ImageTurn_pkey" PRIMARY KEY (id);


--
-- Name: KnowledgeDoc KnowledgeDoc_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."KnowledgeDoc"
    ADD CONSTRAINT "KnowledgeDoc_pkey" PRIMARY KEY (id);


--
-- Name: LightingScene LightingScene_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."LightingScene"
    ADD CONSTRAINT "LightingScene_pkey" PRIMARY KEY (id);


--
-- Name: MediaAsset MediaAsset_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."MediaAsset"
    ADD CONSTRAINT "MediaAsset_pkey" PRIMARY KEY (id);


--
-- Name: Membership Membership_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Membership"
    ADD CONSTRAINT "Membership_pkey" PRIMARY KEY (id);


--
-- Name: ModelProfile ModelProfile_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ModelProfile"
    ADD CONSTRAINT "ModelProfile_pkey" PRIMARY KEY (id);


--
-- Name: ModelSetting ModelSetting_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ModelSetting"
    ADD CONSTRAINT "ModelSetting_pkey" PRIMARY KEY (id);


--
-- Name: OrderNote OrderNote_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."OrderNote"
    ADD CONSTRAINT "OrderNote_pkey" PRIMARY KEY (id);


--
-- Name: OrderRequest OrderRequest_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."OrderRequest"
    ADD CONSTRAINT "OrderRequest_pkey" PRIMARY KEY (id);


--
-- Name: Permission Permission_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Permission"
    ADD CONSTRAINT "Permission_pkey" PRIMARY KEY (id);


--
-- Name: PlanPageImage PlanPageImage_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."PlanPageImage"
    ADD CONSTRAINT "PlanPageImage_pkey" PRIMARY KEY (id);


--
-- Name: PlanProject PlanProject_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."PlanProject"
    ADD CONSTRAINT "PlanProject_pkey" PRIMARY KEY (id);


--
-- Name: Product Product_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Product"
    ADD CONSTRAINT "Product_pkey" PRIMARY KEY (id);


--
-- Name: ProjectAcceptance ProjectAcceptance_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectAcceptance"
    ADD CONSTRAINT "ProjectAcceptance_pkey" PRIMARY KEY (id);


--
-- Name: ProjectAftersaleTicket ProjectAftersaleTicket_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectAftersaleTicket"
    ADD CONSTRAINT "ProjectAftersaleTicket_pkey" PRIMARY KEY (id);


--
-- Name: ProjectCoordinationPoint ProjectCoordinationPoint_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectCoordinationPoint"
    ADD CONSTRAINT "ProjectCoordinationPoint_pkey" PRIMARY KEY (id);


--
-- Name: ProjectExecutionTask ProjectExecutionTask_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectExecutionTask"
    ADD CONSTRAINT "ProjectExecutionTask_pkey" PRIMARY KEY (id);


--
-- Name: ProjectPurchaseLine ProjectPurchaseLine_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectPurchaseLine"
    ADD CONSTRAINT "ProjectPurchaseLine_pkey" PRIMARY KEY (id);


--
-- Name: Project Project_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Project"
    ADD CONSTRAINT "Project_pkey" PRIMARY KEY (id);


--
-- Name: QuoteFee QuoteFee_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."QuoteFee"
    ADD CONSTRAINT "QuoteFee_pkey" PRIMARY KEY (id);


--
-- Name: QuoteItem QuoteItem_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."QuoteItem"
    ADD CONSTRAINT "QuoteItem_pkey" PRIMARY KEY (id);


--
-- Name: QuoteVersion QuoteVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."QuoteVersion"
    ADD CONSTRAINT "QuoteVersion_pkey" PRIMARY KEY (id);


--
-- Name: Quote Quote_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Quote"
    ADD CONSTRAINT "Quote_pkey" PRIMARY KEY (id);


--
-- Name: ReviewConfirmation ReviewConfirmation_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ReviewConfirmation"
    ADD CONSTRAINT "ReviewConfirmation_pkey" PRIMARY KEY (id);


--
-- Name: RolePermission RolePermission_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."RolePermission"
    ADD CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleId", "permissionId");


--
-- Name: Role Role_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Role"
    ADD CONSTRAINT "Role_pkey" PRIMARY KEY (id);


--
-- Name: Tenant Tenant_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Tenant"
    ADD CONSTRAINT "Tenant_pkey" PRIMARY KEY (id);


--
-- Name: TokenLedger TokenLedger_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."TokenLedger"
    ADD CONSTRAINT "TokenLedger_pkey" PRIMARY KEY (id);


--
-- Name: User User_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_pkey" PRIMARY KEY (id);


--
-- Name: _prisma_migrations _prisma_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public._prisma_migrations
    ADD CONSTRAINT _prisma_migrations_pkey PRIMARY KEY (id);


--
-- Name: manual_probe manual_probe_pkey; Type: CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public.manual_probe
    ADD CONSTRAINT manual_probe_pkey PRIMARY KEY (id);


--
-- Name: ApiKey_tenantId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ApiKey_tenantId_idx" ON public."ApiKey" USING btree ("tenantId");


--
-- Name: ApiKey_userId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ApiKey_userId_idx" ON public."ApiKey" USING btree ("userId");


--
-- Name: AuditLog_actorKind_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "AuditLog_actorKind_createdAt_idx" ON public."AuditLog" USING btree ("actorKind", "createdAt");


--
-- Name: AuditLog_requestId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "AuditLog_requestId_idx" ON public."AuditLog" USING btree ("requestId");


--
-- Name: AuditLog_tenantId_actorId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "AuditLog_tenantId_actorId_createdAt_idx" ON public."AuditLog" USING btree ("tenantId", "actorId", "createdAt");


--
-- Name: AuditLog_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "AuditLog_tenantId_createdAt_idx" ON public."AuditLog" USING btree ("tenantId", "createdAt");


--
-- Name: BenchmarkAccount_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "BenchmarkAccount_tenantId_createdAt_idx" ON public."BenchmarkAccount" USING btree ("tenantId", "createdAt");


--
-- Name: BenchmarkAccount_tenantId_enabled_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "BenchmarkAccount_tenantId_enabled_idx" ON public."BenchmarkAccount" USING btree ("tenantId", enabled);


--
-- Name: BenchmarkContent_tenantId_accountId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "BenchmarkContent_tenantId_accountId_idx" ON public."BenchmarkContent" USING btree ("tenantId", "accountId");


--
-- Name: BenchmarkContent_tenantId_accountId_sourceUrl_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "BenchmarkContent_tenantId_accountId_sourceUrl_key" ON public."BenchmarkContent" USING btree ("tenantId", "accountId", "sourceUrl");


--
-- Name: BenchmarkContent_tenantId_collectedAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "BenchmarkContent_tenantId_collectedAt_idx" ON public."BenchmarkContent" USING btree ("tenantId", "collectedAt");


--
-- Name: BenchmarkContent_tenantId_hotScore_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "BenchmarkContent_tenantId_hotScore_idx" ON public."BenchmarkContent" USING btree ("tenantId", "hotScore");


--
-- Name: BenchmarkInsight_tenantId_accountId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "BenchmarkInsight_tenantId_accountId_idx" ON public."BenchmarkInsight" USING btree ("tenantId", "accountId");


--
-- Name: BenchmarkInsight_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "BenchmarkInsight_tenantId_createdAt_idx" ON public."BenchmarkInsight" USING btree ("tenantId", "createdAt");


--
-- Name: CategoryDef_tenantId_active_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "CategoryDef_tenantId_active_idx" ON public."CategoryDef" USING btree ("tenantId", active);


--
-- Name: CategoryDef_tenantId_key_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "CategoryDef_tenantId_key_key" ON public."CategoryDef" USING btree ("tenantId", key);


--
-- Name: ChangeSnapshot_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ChangeSnapshot_tenantId_createdAt_idx" ON public."ChangeSnapshot" USING btree ("tenantId", "createdAt");


--
-- Name: CustomAgent_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "CustomAgent_tenantId_createdAt_idx" ON public."CustomAgent" USING btree ("tenantId", "createdAt");


--
-- Name: CustomAgent_tenantId_name_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "CustomAgent_tenantId_name_key" ON public."CustomAgent" USING btree ("tenantId", name);


--
-- Name: CustomerHouse_tenantId_customerId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "CustomerHouse_tenantId_customerId_idx" ON public."CustomerHouse" USING btree ("tenantId", "customerId");


--
-- Name: CustomerHouse_tenantId_latitude_longitude_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "CustomerHouse_tenantId_latitude_longitude_idx" ON public."CustomerHouse" USING btree ("tenantId", latitude, longitude);


--
-- Name: CustomerHouse_tenantId_updatedAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "CustomerHouse_tenantId_updatedAt_idx" ON public."CustomerHouse" USING btree ("tenantId", "updatedAt");


--
-- Name: Customer_tenantId_name_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Customer_tenantId_name_idx" ON public."Customer" USING btree ("tenantId", name);


--
-- Name: Customer_tenantId_phone_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "Customer_tenantId_phone_key" ON public."Customer" USING btree ("tenantId", phone);


--
-- Name: Customer_tenantId_updatedAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Customer_tenantId_updatedAt_idx" ON public."Customer" USING btree ("tenantId", "updatedAt");


--
-- Name: ExtractedDocument_jobId_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "ExtractedDocument_jobId_key" ON public."ExtractedDocument" USING btree ("jobId");


--
-- Name: ExtractedDocument_tenantId_confirmed_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ExtractedDocument_tenantId_confirmed_idx" ON public."ExtractedDocument" USING btree ("tenantId", confirmed);


--
-- Name: ExtractedField_documentId_key_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "ExtractedField_documentId_key_key" ON public."ExtractedField" USING btree ("documentId", key);


--
-- Name: ExtractionDeficiency_jobId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ExtractionDeficiency_jobId_idx" ON public."ExtractionDeficiency" USING btree ("jobId");


--
-- Name: ExtractionJob_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ExtractionJob_tenantId_createdAt_idx" ON public."ExtractionJob" USING btree ("tenantId", "createdAt");


--
-- Name: FeedbackTicket_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "FeedbackTicket_tenantId_createdAt_idx" ON public."FeedbackTicket" USING btree ("tenantId", "createdAt");


--
-- Name: FloorplanLayout_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "FloorplanLayout_tenantId_createdAt_idx" ON public."FloorplanLayout" USING btree ("tenantId", "createdAt");


--
-- Name: FloorplanLayout_tenantId_projectId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "FloorplanLayout_tenantId_projectId_idx" ON public."FloorplanLayout" USING btree ("tenantId", "projectId");


--
-- Name: GenerationJob_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "GenerationJob_tenantId_createdAt_idx" ON public."GenerationJob" USING btree ("tenantId", "createdAt");


--
-- Name: GenerationJob_tenantId_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "GenerationJob_tenantId_userId_createdAt_idx" ON public."GenerationJob" USING btree ("tenantId", "userId", "createdAt");


--
-- Name: IdempotencyRecord_tenantId_kind_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "IdempotencyRecord_tenantId_kind_idx" ON public."IdempotencyRecord" USING btree ("tenantId", kind);


--
-- Name: ImageConversation_tenantId_updatedAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ImageConversation_tenantId_updatedAt_idx" ON public."ImageConversation" USING btree ("tenantId", "updatedAt");


--
-- Name: ImageTurn_conversationId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ImageTurn_conversationId_createdAt_idx" ON public."ImageTurn" USING btree ("conversationId", "createdAt");


--
-- Name: ImageTurn_parentId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ImageTurn_parentId_idx" ON public."ImageTurn" USING btree ("parentId");


--
-- Name: KnowledgeDoc_tenantId_enabled_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "KnowledgeDoc_tenantId_enabled_idx" ON public."KnowledgeDoc" USING btree ("tenantId", enabled);


--
-- Name: LightingScene_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "LightingScene_tenantId_createdAt_idx" ON public."LightingScene" USING btree ("tenantId", "createdAt");


--
-- Name: MediaAsset_clientRequestId_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "MediaAsset_clientRequestId_key" ON public."MediaAsset" USING btree ("clientRequestId");


--
-- Name: MediaAsset_deletedAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "MediaAsset_deletedAt_idx" ON public."MediaAsset" USING btree ("deletedAt");


--
-- Name: MediaAsset_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "MediaAsset_tenantId_createdAt_idx" ON public."MediaAsset" USING btree ("tenantId", "createdAt");


--
-- Name: Membership_userId_tenantId_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "Membership_userId_tenantId_key" ON public."Membership" USING btree ("userId", "tenantId");


--
-- Name: ModelProfile_name_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "ModelProfile_name_key" ON public."ModelProfile" USING btree (name);


--
-- Name: ModelProfile_tenantId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ModelProfile_tenantId_idx" ON public."ModelProfile" USING btree ("tenantId");


--
-- Name: ModelSetting_scope_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "ModelSetting_scope_key" ON public."ModelSetting" USING btree (scope);


--
-- Name: OrderNote_orderId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "OrderNote_orderId_createdAt_idx" ON public."OrderNote" USING btree ("orderId", "createdAt");


--
-- Name: OrderRequest_tenantId_customerId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "OrderRequest_tenantId_customerId_idx" ON public."OrderRequest" USING btree ("tenantId", "customerId");


--
-- Name: OrderRequest_tenantId_journeyStage_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "OrderRequest_tenantId_journeyStage_idx" ON public."OrderRequest" USING btree ("tenantId", "journeyStage");


--
-- Name: OrderRequest_tenantId_status_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "OrderRequest_tenantId_status_createdAt_idx" ON public."OrderRequest" USING btree ("tenantId", status, "createdAt");


--
-- Name: Permission_action_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "Permission_action_key" ON public."Permission" USING btree (action);


--
-- Name: PlanPageImage_tenantId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "PlanPageImage_tenantId_idx" ON public."PlanPageImage" USING btree ("tenantId");


--
-- Name: PlanPageImage_tenantId_pageType_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "PlanPageImage_tenantId_pageType_key" ON public."PlanPageImage" USING btree ("tenantId", "pageType");


--
-- Name: PlanProject_clientRequestId_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "PlanProject_clientRequestId_key" ON public."PlanProject" USING btree ("clientRequestId");


--
-- Name: PlanProject_shareToken_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "PlanProject_shareToken_key" ON public."PlanProject" USING btree ("shareToken");


--
-- Name: PlanProject_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "PlanProject_tenantId_createdAt_idx" ON public."PlanProject" USING btree ("tenantId", "createdAt");


--
-- Name: PlanProject_tenantId_projectId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "PlanProject_tenantId_projectId_idx" ON public."PlanProject" USING btree ("tenantId", "projectId");


--
-- Name: Product_category_sortOrder_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Product_category_sortOrder_idx" ON public."Product" USING btree (category, "sortOrder");


--
-- Name: Product_sku_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Product_sku_idx" ON public."Product" USING btree (sku);


--
-- Name: Product_tenantId_category_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Product_tenantId_category_idx" ON public."Product" USING btree ("tenantId", category);


--
-- Name: ProjectAcceptance_tenantId_projectId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ProjectAcceptance_tenantId_projectId_idx" ON public."ProjectAcceptance" USING btree ("tenantId", "projectId");


--
-- Name: ProjectAftersaleTicket_tenantId_projectId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ProjectAftersaleTicket_tenantId_projectId_idx" ON public."ProjectAftersaleTicket" USING btree ("tenantId", "projectId");


--
-- Name: ProjectCoordinationPoint_tenantId_projectId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ProjectCoordinationPoint_tenantId_projectId_idx" ON public."ProjectCoordinationPoint" USING btree ("tenantId", "projectId");


--
-- Name: ProjectExecutionTask_tenantId_projectId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ProjectExecutionTask_tenantId_projectId_idx" ON public."ProjectExecutionTask" USING btree ("tenantId", "projectId");


--
-- Name: ProjectPurchaseLine_tenantId_projectId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "ProjectPurchaseLine_tenantId_projectId_idx" ON public."ProjectPurchaseLine" USING btree ("tenantId", "projectId");


--
-- Name: Project_tenantId_customerId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Project_tenantId_customerId_idx" ON public."Project" USING btree ("tenantId", "customerId");


--
-- Name: Project_tenantId_updatedAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Project_tenantId_updatedAt_idx" ON public."Project" USING btree ("tenantId", "updatedAt");


--
-- Name: QuoteFee_quoteId_sortOrder_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "QuoteFee_quoteId_sortOrder_idx" ON public."QuoteFee" USING btree ("quoteId", "sortOrder");


--
-- Name: QuoteFee_tenantId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "QuoteFee_tenantId_idx" ON public."QuoteFee" USING btree ("tenantId");


--
-- Name: QuoteItem_quoteId_sortOrder_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "QuoteItem_quoteId_sortOrder_idx" ON public."QuoteItem" USING btree ("quoteId", "sortOrder");


--
-- Name: QuoteItem_tenantId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "QuoteItem_tenantId_idx" ON public."QuoteItem" USING btree ("tenantId");


--
-- Name: QuoteVersion_quoteId_revision_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "QuoteVersion_quoteId_revision_key" ON public."QuoteVersion" USING btree ("quoteId", revision);


--
-- Name: QuoteVersion_revokedShareToken_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "QuoteVersion_revokedShareToken_key" ON public."QuoteVersion" USING btree ("revokedShareToken");


--
-- Name: QuoteVersion_shareToken_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "QuoteVersion_shareToken_key" ON public."QuoteVersion" USING btree ("shareToken");


--
-- Name: QuoteVersion_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "QuoteVersion_tenantId_createdAt_idx" ON public."QuoteVersion" USING btree ("tenantId", "createdAt");


--
-- Name: Quote_tenantId_customerName_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Quote_tenantId_customerName_idx" ON public."Quote" USING btree ("tenantId", "customerName");


--
-- Name: Quote_tenantId_orderId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Quote_tenantId_orderId_idx" ON public."Quote" USING btree ("tenantId", "orderId");


--
-- Name: Quote_tenantId_projectId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Quote_tenantId_projectId_idx" ON public."Quote" USING btree ("tenantId", "projectId");


--
-- Name: Quote_tenantId_quoteNo_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "Quote_tenantId_quoteNo_key" ON public."Quote" USING btree ("tenantId", "quoteNo");


--
-- Name: Quote_tenantId_status_updatedAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Quote_tenantId_status_updatedAt_idx" ON public."Quote" USING btree ("tenantId", status, "updatedAt");


--
-- Name: ReviewConfirmation_jobId_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "ReviewConfirmation_jobId_key" ON public."ReviewConfirmation" USING btree ("jobId");


--
-- Name: Role_key_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "Role_key_key" ON public."Role" USING btree (key);


--
-- Name: Role_tenantId_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "Role_tenantId_idx" ON public."Role" USING btree ("tenantId");


--
-- Name: Tenant_slug_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "Tenant_slug_key" ON public."Tenant" USING btree (slug);


--
-- Name: TokenLedger_tenantId_createdAt_idx; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE INDEX "TokenLedger_tenantId_createdAt_idx" ON public."TokenLedger" USING btree ("tenantId", "createdAt");


--
-- Name: User_phone_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX "User_phone_key" ON public."User" USING btree (phone);


--
-- Name: idempotency_tenant_key; Type: INDEX; Schema: public; Owner: smarthome
--

CREATE UNIQUE INDEX idempotency_tenant_key ON public."IdempotencyRecord" USING btree ("tenantId", key);


--
-- Name: ApiKey ApiKey_auditLogId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ApiKey"
    ADD CONSTRAINT "ApiKey_auditLogId_fkey" FOREIGN KEY ("auditLogId") REFERENCES public."AuditLog"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ApiKey ApiKey_tenantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ApiKey"
    ADD CONSTRAINT "ApiKey_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES public."Tenant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ApiKey ApiKey_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ApiKey"
    ADD CONSTRAINT "ApiKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ChangeSnapshot ChangeSnapshot_auditLogId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ChangeSnapshot"
    ADD CONSTRAINT "ChangeSnapshot_auditLogId_fkey" FOREIGN KEY ("auditLogId") REFERENCES public."AuditLog"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ChangeSnapshot ChangeSnapshot_tenantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ChangeSnapshot"
    ADD CONSTRAINT "ChangeSnapshot_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES public."Tenant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: CustomerHouse CustomerHouse_customerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."CustomerHouse"
    ADD CONSTRAINT "CustomerHouse_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES public."Customer"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ExtractedDocument ExtractedDocument_jobId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ExtractedDocument"
    ADD CONSTRAINT "ExtractedDocument_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES public."ExtractionJob"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ExtractedField ExtractedField_documentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ExtractedField"
    ADD CONSTRAINT "ExtractedField_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES public."ExtractedDocument"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ExtractionDeficiency ExtractionDeficiency_jobId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ExtractionDeficiency"
    ADD CONSTRAINT "ExtractionDeficiency_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES public."ExtractionJob"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: FloorplanLayout FloorplanLayout_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."FloorplanLayout"
    ADD CONSTRAINT "FloorplanLayout_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ImageTurn ImageTurn_conversationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ImageTurn"
    ADD CONSTRAINT "ImageTurn_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES public."ImageConversation"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Membership Membership_roleId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Membership"
    ADD CONSTRAINT "Membership_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES public."Role"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Membership Membership_tenantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Membership"
    ADD CONSTRAINT "Membership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES public."Tenant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Membership Membership_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Membership"
    ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: OrderNote OrderNote_orderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."OrderNote"
    ADD CONSTRAINT "OrderNote_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES public."OrderRequest"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: OrderRequest OrderRequest_customerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."OrderRequest"
    ADD CONSTRAINT "OrderRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES public."Customer"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: PlanProject PlanProject_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."PlanProject"
    ADD CONSTRAINT "PlanProject_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ProjectAcceptance ProjectAcceptance_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectAcceptance"
    ADD CONSTRAINT "ProjectAcceptance_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProjectAftersaleTicket ProjectAftersaleTicket_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectAftersaleTicket"
    ADD CONSTRAINT "ProjectAftersaleTicket_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProjectCoordinationPoint ProjectCoordinationPoint_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectCoordinationPoint"
    ADD CONSTRAINT "ProjectCoordinationPoint_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProjectExecutionTask ProjectExecutionTask_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectExecutionTask"
    ADD CONSTRAINT "ProjectExecutionTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: ProjectPurchaseLine ProjectPurchaseLine_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ProjectPurchaseLine"
    ADD CONSTRAINT "ProjectPurchaseLine_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Project Project_customerHouseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Project"
    ADD CONSTRAINT "Project_customerHouseId_fkey" FOREIGN KEY ("customerHouseId") REFERENCES public."CustomerHouse"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Project Project_customerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Project"
    ADD CONSTRAINT "Project_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES public."Customer"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Project Project_orderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Project"
    ADD CONSTRAINT "Project_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES public."OrderRequest"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: QuoteFee QuoteFee_quoteId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."QuoteFee"
    ADD CONSTRAINT "QuoteFee_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES public."Quote"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: QuoteItem QuoteItem_productId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."QuoteItem"
    ADD CONSTRAINT "QuoteItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES public."Product"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: QuoteItem QuoteItem_quoteId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."QuoteItem"
    ADD CONSTRAINT "QuoteItem_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES public."Quote"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: QuoteVersion QuoteVersion_quoteId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."QuoteVersion"
    ADD CONSTRAINT "QuoteVersion_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES public."Quote"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Quote Quote_orderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Quote"
    ADD CONSTRAINT "Quote_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES public."OrderRequest"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: Quote Quote_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Quote"
    ADD CONSTRAINT "Quote_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: ReviewConfirmation ReviewConfirmation_jobId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."ReviewConfirmation"
    ADD CONSTRAINT "ReviewConfirmation_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES public."ExtractionJob"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: RolePermission RolePermission_permissionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."RolePermission"
    ADD CONSTRAINT "RolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES public."Permission"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: RolePermission RolePermission_roleId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."RolePermission"
    ADD CONSTRAINT "RolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES public."Role"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: Role Role_tenantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."Role"
    ADD CONSTRAINT "Role_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES public."Tenant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TokenLedger TokenLedger_tenantId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."TokenLedger"
    ADD CONSTRAINT "TokenLedger_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES public."Tenant"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: TokenLedger TokenLedger_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: smarthome
--

ALTER TABLE ONLY public."TokenLedger"
    ADD CONSTRAINT "TokenLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict nARBmU5hGPhEx34OU1A1xo7guVZ5wfAyQEsUlicRigOtrd4hwVxypH1ttnDwi9z

