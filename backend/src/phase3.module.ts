import { Module } from '@nestjs/common';
import { AgendaController } from './agenda/agenda.controller';
import { AgendaService } from './agenda/agenda.service';
import { InboxController } from './inbox/inbox.controller';
import { InboxService } from './inbox/inbox.service';
import { JointController } from './joint/joint.controller';
import { JointService } from './joint/joint.service';
import { MessagesController } from './messages/messages.controller';
import { MessagesService } from './messages/messages.service';
import { MinutesModule } from './minutes/minutes.module';
import { TasksController } from './tasks/tasks.controller';
import { TasksService } from './tasks/tasks.service';

/** Committee workspaces: tasks and decisions, the coordinator's agenda, joint meetings, private channels, action inbox. */
@Module({
  imports: [MinutesModule],
  controllers: [TasksController, AgendaController, JointController, MessagesController, InboxController],
  providers: [TasksService, AgendaService, JointService, MessagesService, InboxService],
})
export class WorkspacesModule {}
