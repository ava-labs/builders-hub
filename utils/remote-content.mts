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
  const github = await getGitHubSections();
  const allSections = [...getFixedSections(), ...github.sections];

  // Flatten all configs for gitignore update
  const allConfigs = allSections.flatMap(section => section.configs);
  const outputs = [...allConfigs, ...PINNED_DOCS];

  // updateGitignore rebuilds its section from this list, so a failed listing would drop that section's paths.
  if (github.failures.length === 0) {
    console.log(`📝 Updating .gitignore with ${outputs.length} output paths...`);
    await updateGitignore(outputs);
  }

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
  if (github.failures.length > 0) {
    console.error(`\n❌ ${github.failures.length} section(s) could not be listed, so none of their pages were written:`);
    for (const { name, error } of github.failures) console.error(`  ${name}: ${error}`);
  }
  const leftOut = [...missing, ...pinned.leftOut];
  if (leftOut.length > 0) {
    console.error(`\n❌ ${leftOut.length} remote page(s) left out:`);
    for (const page of leftOut) console.error(`  ${page.outputPath} (source: ${page.sourceUrl})`);
  }
  if (pinned.withoutEmbed.length > 0) {
    console.warn(`\n⚠️ ${pinned.withoutEmbed.length} page(s) published without an embed:`);
    for (const page of pinned.withoutEmbed) console.warn(`  ${page.outputPath} (embed: ${page.sourceUrl})`);
  }
  const problems = github.failures.length + leftOut.length + pinned.withoutEmbed.length;
  process.exitCode = leftOutExitCode(problems, process.env);
}

main().catch((error) => {
  console.error(error);
  // A run that stopped early left pages out too.
  process.exitCode = leftOutExitCode(1, process.env);
});
