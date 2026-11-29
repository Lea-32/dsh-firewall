/** 仅校验项目配置，不联网，也不输出敏感值。 */
import { loadLiveModelConfig, ModelConfigError } from '../src/config/live-model.ts';

try {
  const config = loadLiveModelConfig();
  console.log(JSON.stringify({ status: 'CONFIGURED', networkRequestMade: false, model: config }, null, 2));
} catch (error) {
  if (error instanceof ModelConfigError) {
    console.log(JSON.stringify({ status: 'WAITING_CONFIGURATION', missingOrInvalidFields: error.fields,
      template: '.env.example', networkRequestMade: false }, null, 2));
    process.exitCode = 2;
  } else {
    console.error('Could not read the project model configuration; no request was sent.');
    process.exitCode = 1;
  }
}
