// Main orchestrator script for remote content processing
import * as fs from 'fs';
import { PINNED_DOCS, type VersionPins } from '../scripts/pinned-docs.mjs';
import { updateGitignore, processFile, leftOutExitCode, type FileConfig } from './remote-content/shared.mts';
import { parsers } from './remote-content/parsers/index.mts';
import { processPinnedDocs } from './remote-content/pinned.mts';
import { getFixedSections, getGitHubSections } from './remote-content/sections.mts';

/**
 * Process files for a specific section. Returns the configs whose source gave no content.
 */
async function processSection(sectionName: string, configs: FileConfig[]): Promise<FileConfig[]> {
  console.log(`\n🔄 Processing ${sectionName} section (${configs.length} files)...`);

  const missing: FileConfig[] = [];
  for (const fileConfig of configs) {
    if (!(await processFile(fileConfig, parsers[sectionName]))) missing.push(fileConfig);
  }

  console.log(`✅ Completed ${sectionName} section`);
  return missing;
}

async function main(): Promise<void> {
  console.log('🚀 Starting remote content processing...\n');

  // Collect all file configurations organized by section
  const allSections = [...getFixedSections(), ...(await getGitHubSections())];

  // Flatten all configs for gitignore update
  const allConfigs = allSections.flatMap(section => section.configs);
  const outputs = [...allConfigs, ...PINNED_DOCS];

  console.log(`📝 Updating .gitignore with ${outputs.length} output paths...`);
  await updateGitignore(outputs);

  // Process each section
  const missing: FileConfig[] = [];
  for (const section of allSections) {
    missing.push(...(await processSection(section.name, section.configs)));
  }

  const versions: VersionPins = JSON.parse(fs.readFileSync('scripts/versions.json', 'utf8'));
  const pinned = await processPinnedDocs(versions);

  console.log(`\n🎉 All sections completed! Processed ${outputs.length} files total.`);

  // A page left out (usually an upstream repo moved or deleted the file, or a release does not have it) is missing
  // from the site, and the docs sidebar drops its link. leftOutExitCode fails only the nightly run, never a deploy.
  const leftOut = [...missing, ...pinned.leftOut];
  if (leftOut.length > 0) {
    console.error(`\n❌ ${leftOut.length} remote page(s) left out:`);
    for (const page of leftOut) console.error(`  ${page.outputPath} (source: ${page.sourceUrl})`);
  }
  if (pinned.withoutEmbed.length > 0) {
    console.warn(`\n⚠️ ${pinned.withoutEmbed.length} page(s) published without an embed:`);
    for (const page of pinned.withoutEmbed) console.warn(`  ${page.outputPath} (embed: ${page.sourceUrl})`);
  }
  process.exitCode = leftOutExitCode(leftOut.length + pinned.withoutEmbed.length, process.env);
}

main().catch(console.error);
