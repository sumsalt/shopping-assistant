import { restartTasksHandler } from '../../tasks/engine/handlers'
import { renewService } from '../../tasks/kinds'

export default restartTasksHandler(renewService)
