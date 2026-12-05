import { Module } from '@nestjs/common';
import { AI_PROVIDER, RuleBasedProvider } from './ai/ai.provider';
import { LocalStorage, STORAGE } from '../storage/storage.service';
import { MinutesController } from './minutes.controller';
import { MinutesService } from './minutes.service';

@Module({
  controllers: [MinutesController],
  providers: [
    MinutesService,
    // Swap RuleBasedProvider for a Gemini or Whisper implementation once the client chooses (plan open question 1).
    { provide: AI_PROVIDER, useClass: RuleBasedProvider },
    { provide: STORAGE, useClass: LocalStorage },
  ],
  exports: [MinutesService, AI_PROVIDER],
})
export class MinutesModule {}
