package ec.com.jeffersonmejia.aiops.features.intelligence.presentation;

import ec.com.jeffersonmejia.aiops.features.intelligence.application.services.ModelCatalog;
import ec.com.jeffersonmejia.aiops.features.intelligence.domain.ModelList;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/ai")
public class ModelController {

    private final ModelCatalog catalog;

    public ModelController(ModelCatalog catalog) {
        this.catalog = catalog;
    }

    @GetMapping("/models")
    public ModelList models() {
        return catalog.list();
    }
}
