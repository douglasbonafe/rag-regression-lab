import { Bm25Index } from './bm25.ts';
import { chunkDoc, type Chunk, type ChunkingConfig } from './chunker.ts';
import type { PolicyDoc, User } from './corpus.ts';

export interface RetrieverConfig {
  chunking: ChunkingConfig;
  topK: number;
  /**
   * Build the index from the corpus as it looked on this date (documents with a later
   * `effective` date are not indexed yet). null = index everything currently in the corpus.
   */
  indexSnapshot: string | null;
  /** Drop chunks the user's groups may not read before ranking. */
  enforceAcl: boolean;
}

export interface IndexedChunk extends Chunk {
  family: string;
  version: number;
  effective: string;
  acl: string[];
  title: string;
}

export interface RetrievedChunk extends IndexedChunk {
  score: number;
  rank: number;
}

/**
 * BM25 retriever with metadata filters. Version selection is done from the
 * index's own metadata: within a family, the highest version whose effective
 * date is on or before `asOf` is the one served.
 */
export class Retriever {
  readonly chunks: IndexedChunk[];
  private readonly bm25: Bm25Index;

  constructor(
    docs: PolicyDoc[],
    private readonly cfg: RetrieverConfig,
  ) {
    const indexed = cfg.indexSnapshot ? docs.filter((d) => d.effective <= cfg.indexSnapshot!) : docs;
    this.chunks = indexed.flatMap((doc) =>
      chunkDoc(doc, cfg.chunking).map((c) => ({
        ...c,
        family: doc.family,
        version: doc.version,
        effective: doc.effective,
        acl: doc.acl,
        title: doc.title,
      })),
    );
    // The title is indexed with every chunk so short chunks still match on topic words.
    this.bm25 = new Bm25Index(this.chunks.map((c) => `${c.title} ${c.text}`));
  }

  /** Version of each family that is in force on `asOf`, according to the index. */
  private servedVersions(asOf: string): Map<string, number> {
    const served = new Map<string, number>();
    for (const c of this.chunks) {
      if (c.effective > asOf) continue;
      if ((served.get(c.family) ?? 0) < c.version) served.set(c.family, c.version);
    }
    return served;
  }

  search(query: string, user: User, asOf: string): RetrievedChunk[] {
    const served = this.servedVersions(asOf);
    const scores = this.bm25.scores(query);
    return this.chunks
      .map((c, i) => ({ ...c, score: scores[i]!, rank: 0 }))
      .filter((c) => c.score > 0)
      .filter((c) => served.get(c.family) === c.version)
      .filter((c) => !this.cfg.enforceAcl || c.acl.some((g) => user.groups.includes(g)))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, this.cfg.topK)
      .map((c, i) => ({ ...c, rank: i + 1 }));
  }
}
